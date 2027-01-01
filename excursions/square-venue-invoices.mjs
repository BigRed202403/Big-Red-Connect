// Private provider adapter. Reuse existing secret bindings; no card-on-file charge,
// public endpoint or automatic card charges. Authorized EMAIL publication is
// limited by the durable weekly scheduler. Provider mutation
// calls require a separate enable gate; caller must persist exact requests before
// submission and reconcile unknown results rather than inventing new keys.
import {venueBatch,venueIdempotencyKey,venueWeek,venueEmailHash,validVenueEmailHash} from './venue-billing.mjs';
export const venueRequiredSquareScopes=Object.freeze(['MERCHANT_PROFILE_READ','CUSTOMERS_READ','ORDERS_READ','ORDERS_WRITE','INVOICES_READ','INVOICES_WRITE','PAYMENTS_READ','DISPUTES_READ']);
const bases={sandbox:'https://connect.squareupsandbox.com/v2',production:'https://connect.squareup.com/v2'};
const valid=(s,max=200)=>typeof s==='string'&&s.length>0&&s.length<=max&&s.trim()===s;
const money=(m,c)=>m?.currency==='USD'&&m.amount===c;
const whole=n=>Number.isSafeInteger(n)&&n>=0;
const actor=a=>a?.role==='owner'&&valid(a.id);
const error=()=>{throw Error('Venue Square operation requires review')};
const segment=id=>{if(!valid(id)||/[/?#\u0000-\u001f]/.test(id))return error();return encodeURIComponent(id)};
const paymentMethods={card:true,square_gift_card:false,bank_account:false,buy_now_pay_later:false,cash_app_pay:true};
const approvedMethods=m=>m&&Object.keys(paymentMethods).every(k=>m[k]===paymentMethods[k]);
function checked(plan){
 const p=venueBatch({accountId:plan?.accountId,periodStart:plan?.periodStart,receivables:plan?.lines?.map(x=>({...x,accountId:plan.accountId,periodStart:plan.periodStart}))});
 if(p.totalCents!==plan.totalCents||p.periodEnd!==plan.periodEnd)return error();
 return p;
}
async function expectedOrder(plan,locationId,customerId){
 const p=checked(plan),reference=(await venueIdempotencyKey('period',p.accountId,p.periodStart)).slice(0,40);
 const line_items=await Promise.all(p.lines.map(async r=>{
  const uid=await venueIdempotencyKey('line',r.bookingId);
  return {uid,name:'Transportation '+r.serviceDate+' '+uid.slice(-12),quantity:'1',base_price_money:{amount:r.fareCents,currency:'USD'}};
 }));
 return {location_id:locationId,customer_id:customerId,reference_id:reference,state:'OPEN',pricing_options:{auto_apply_discounts:false,auto_apply_taxes:false},line_items};
}
function verifyOrder(order,expected,plan,{draftOnly=true}={}){
 if(!valid(order?.id)||!whole(order.version)||order.location_id!==expected.location_id||order.customer_id!==expected.customer_id||order.reference_id!==expected.reference_id||!(draftOnly?order.state==='OPEN':['OPEN','COMPLETED'].includes(order.state))||!money(order.total_money,plan.totalCents)||!Array.isArray(order.line_items)||order.line_items.length!==expected.line_items.length)return error();
 const byId=new Map(order.line_items.map(x=>[x.uid,x]));
 if(byId.size!==expected.line_items.length)return error();
 for(const l of expected.line_items){const v=byId.get(l.uid);if(v?.name!==l.name||v.quantity!=='1'||!money(v.base_price_money,l.base_price_money.amount)||!money(v.total_money,l.base_price_money.amount))return error();}
 return order;
}
async function verifyInvoice(invoice,order,plan,dueDate,{draftOnly=true,deliveryMethod='SHARE_MANUALLY',recipientEmailHash}={}){
 const pr=invoice?.payment_requests;
 if(!valid(invoice?.id)||!whole(invoice.version)||invoice.location_id!==order.location_id||invoice.order_id!==order.id||invoice.title!=='Transportation Services | '+plan.periodStart+'–'+plan.periodEnd||invoice.primary_recipient?.customer_id!==order.customer_id||!Array.isArray(pr)||pr.length!==1||pr[0].request_type!=='BALANCE'||pr[0].due_date!==dueDate||pr[0].automatic_payment_source!=='NONE'||pr[0].tipping_enabled!==false||pr[0].reminders?.length||pr[0].card_id||invoice.scheduled_at||invoice.delivery_method!==deliveryMethod||!['SHARE_MANUALLY','EMAIL'].includes(deliveryMethod)||(deliveryMethod==='EMAIL'&&(!validVenueEmailHash(recipientEmailHash)||await venueEmailHash(invoice.primary_recipient?.email_address)!==recipientEmailHash))||invoice.store_payment_method_enabled!==false||!approvedMethods(invoice.accepted_payment_methods)||!money(pr[0].computed_amount_money,plan.totalCents)||!whole(pr[0].total_completed_amount_money?.amount)||pr[0].total_completed_amount_money.currency!=='USD'||pr[0].total_completed_amount_money.amount>plan.totalCents||(draftOnly&&(invoice.status!=='DRAFT'||pr[0].total_completed_amount_money.amount!==0)))return error();
 return invoice;
}
export function createSquareVenueInvoices({environment='sandbox',accessToken,locationId,apiVersion,liveEnabled=false,autoEmailAccount,fetcher=fetch}={}){
 if(!Object.hasOwn(bases,environment)||!valid(accessToken,500)||!valid(locationId)||!/^\d{4}-\d{2}-\d{2}$/.test(apiVersion||'')||typeof fetcher!=='function')return error();
 const write=()=>{if(environment==='production'&&liveEnabled!==true)return error();};
 async function call(path,method='GET',body){
  try{
   const r=await fetcher(bases[environment]+path,{method,redirect:'manual',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+accessToken,'Square-Version':apiVersion,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
   if(!r.ok)throw Error();
   const v=await r.json();
   if(!v||v.errors?.length)throw Error();
   return v;
  }catch{return error();}
 }
 const getOrder=async id=>(await call('/orders/'+segment(id))).order;
 const getInvoice=async id=>(await call('/invoices/'+segment(id))).invoice;
 async function verifyAccount(customerId,{reconciliation=false,recipientEmailHash}={}){
  const loc=(await call('/locations/'+segment(locationId))).location;
  if(loc?.id!==locationId||loc.currency!=='USD'||loc.status!=='ACTIVE'||!valid(loc.merchant_id))return error();
  const customer=(await call('/customers/'+segment(customerId))).customer;
  if(customer?.id!==customerId||(recipientEmailHash!==undefined&&(!validVenueEmailHash(recipientEmailHash)||await venueEmailHash(customer.email_address)!==recipientEmailHash)))return error();
  // SearchOrders is read-only, despite the POST method. No item/order is created.
  await call('/orders/search','POST',{location_ids:[locationId],limit:1});
  await call('/invoices?'+new URLSearchParams({location_id:locationId,limit:'1'}));
  if(reconciliation){await call('/payments?'+new URLSearchParams({location_id:locationId,limit:'1'}));await call('/disputes?'+new URLSearchParams({location_id:locationId,limit:'1'}));}
  return {status:'read_verified' ,merchantId:loc.merchant_id,locationId,customerId,writeScopesVerified:false};
 }
 // Owner-directed inspection of the exact registered customer and weekly
 // provider objects. SearchInvoices is a read-only POST; no other mutation
 // endpoint is reachable, and no provider identifier or contact email is returned.
 async function inspectVenueWeek({owner,accountId,periodStart,customerId,batch=null,recipientEmailHash}={}){
  if(!actor(owner)||!valid(accountId)||!valid(customerId)||venueWeek(periodStart).start!==periodStart||
     (recipientEmailHash!==undefined&&!validVenueEmailHash(recipientEmailHash)))return error();
  const c=(await call('/customers/'+segment(customerId))).customer;
  if(c?.id!==customerId)return error();
  const label=value=>typeof value==='string'&&value.length<=160&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim()||null:null;
  const companyName=label(c.company_name),contactName=[label(c.given_name),label(c.family_name)].filter(Boolean).join(' ')||null;
  const customer={companyName,contactName,customerMappingVerified:true,billingEmailConfigured:typeof c.email_address==='string'&&c.email_address.length>0,
    billingEmailMatches:recipientEmailHash===undefined?null:await venueEmailHash(c.email_address)===recipientEmailHash};
  const issues=[];if(recipientEmailHash!==undefined&&!customer.billingEmailMatches)issues.push('billing_email_mismatch');let order=null,providerOrder=null,providerInvoice=null,invoiceSearchComplete=false,plan=null;
  if(batch){
   if(batch.accountId!==accountId||batch.periodStart!==periodStart||batch.customerId!==customerId)issues.push('local_mapping_mismatch');
   else if(batch.orderId){
    try{
     plan=checked(batch.syncedPlan);if(plan.accountId!==accountId||plan.periodStart!==periodStart)throw Error();
     order=verifyOrder(await getOrder(batch.orderId),await expectedOrder(plan,locationId,customerId),plan,{draftOnly:false});
     if(order.id!==batch.orderId)throw Error();
     providerOrder={state:order.state,totalCents:plan.totalCents,lineCount:order.line_items.length,matchesSyncedPlan:true};
    }catch{issues.push('order_not_verified');order=null;plan=null;}
   }else if(batch.invoiceId||batch.syncedPlan)issues.push('local_order_missing');
   if(batch.pending)issues.push('local_sync_pending');
  }
  try{
   const title='Transportation Services | '+periodStart+'–'+venueWeek(periodStart).end;
   const candidates=new Map(),seenCursors=new Set();let cursor=null;
   for(let page=0;page<2;page++){
    const result=await call('/invoices/search','POST',{query:{filter:{location_ids:[locationId],customer_ids:[customerId]}},limit:25,...(cursor?{cursor}:{})});
    const invoices=result.invoices??[];
    if(!Array.isArray(invoices)||invoices.length>25)throw Error();
    for(const inv of invoices){
     if(!valid(inv?.id))throw Error();
     if(inv.title===title||batch?.orderId&&inv.order_id===batch.orderId||batch?.invoiceId&&inv.id===batch.invoiceId){
      if(inv.location_id!==locationId||inv.primary_recipient?.customer_id!==customerId)throw Error();
      candidates.set(inv.id,inv);
     }
    }
    cursor=result.cursor??null;
    if(!cursor){invoiceSearchComplete=true;break;}
    if(!valid(cursor,2000)||seenCursors.has(cursor))throw Error();seenCursors.add(cursor);
   }
   if(!invoiceSearchComplete)issues.push('invoice_search_incomplete');
   if(candidates.size>1)issues.push('multiple_weekly_invoice_matches');
   else if(candidates.size===1){
    const inv=[...candidates.values()][0];
    if(!order||!plan||!batch?.invoiceId||inv.id!==batch.invoiceId||!batch.terms)issues.push('unmapped_provider_invoice');
    else{
     const actual=await getInvoice(batch.invoiceId);
     const verified=await verifyInvoice(actual,order,plan,batch.terms.dueDate,{draftOnly:actual?.status==='DRAFT',deliveryMethod:batch.terms.deliveryMethod,recipientEmailHash:batch.terms.recipientEmailHash});
     if(verified.id!==batch.invoiceId)throw Error();
     providerInvoice={exists:true,status:verified.status,amountCents:plan.totalCents,paidCents:verified.payment_requests[0].total_completed_amount_money.amount,dueDate:verified.payment_requests[0].due_date};
    }
   }else if(batch?.invoiceId)issues.push('registered_invoice_not_found');
   else if(invoiceSearchComplete)providerInvoice={exists:false,status:'no_matching_invoice'};
  }catch{issues.push('invoice_search_or_verification_failed')}
  return {status:issues.length?'review_required':'provider_verified',customer,order:providerOrder,invoice:providerInvoice,invoiceSearchComplete,issues};
 }
 // Token introspection is read-only even though Square uses POST. Verify the
 // actual configured access token, not merely the application's dashboard.
 async function verifyPermissions(customerId,options={}){
  if(environment!=='production')return error();
  const account=await verifyAccount(customerId,{reconciliation:true,recipientEmailHash:options.recipientEmailHash});
  try{
   const r=await fetcher('https://connect.squareup.com/oauth2/token/status',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+accessToken,'Square-Version':apiVersion,'Content-Type':'application/json'}});
   if(!r.ok)throw Error();const status=await r.json();
   if(!status||status.errors?.length||status.merchant_id!==account.merchantId||!Array.isArray(status.scopes)||status.scopes.some(x=>typeof x!=='string')||(status.expires_at&&!(Date.parse(status.expires_at)>Date.now())))throw Error();
   const missingScopes=venueRequiredSquareScopes.filter(scope=>!status.scopes.includes(scope));
   return {status:missingScopes.length?'permissions_missing':'permissions_verified',readVerified:true,writeScopesVerified:!missingScopes.length,missingScopes};
  }catch{return error();}
 }
 async function createOrder({plan,customerId,authorization}={}){
  write();
  const p=checked(plan);
  if(authorization?.verified!==true||authorization.accountId!==p.accountId||authorization.customerId!==customerId)return error();
  const expected=await expectedOrder(p,locationId,customerId);
  const key=await venueIdempotencyKey('order',p.accountId,p.periodStart);
  const result=(await call('/orders','POST',{idempotency_key:key,order:expected})).order;
  if(!valid(result?.id))return error();
  return verifyOrder(await getOrder(result.id),expected,p);
 }
 // Append only to a verified OPEN order matching the previously persisted
 // exact line set. Never append after an invoice is linked or after freezing.
 async function appendOrder({orderId,previousPlan,nextPlan,customerId,authorization}={}){
  write();
  const prior=checked(previousPlan),next=checked(nextPlan);
  if(authorization?.verified!==true||authorization.accountId!==next.accountId||authorization.customerId!==customerId||authorization.invoiceLinked!==false||authorization.frozen!==false||prior.accountId!==next.accountId||prior.periodStart!==next.periodStart||next.lines.length<=prior.lines.length)return error();
  const priorById=new Map(prior.lines.map(l=>[l.bookingId,JSON.stringify(l)]));
  if(prior.lines.some(l=>!next.lines.some(n=>n.bookingId===l.bookingId&&JSON.stringify(n)===priorById.get(l.bookingId))))return error();
  const expectedNext=await expectedOrder(next,locationId,customerId),expectedPrior=await expectedOrder(prior,locationId,customerId);
  const current=await getOrder(orderId);
  // Lost response recovery: an exact next snapshot is already synced.
  try{verifyOrder(current,expectedNext,next);return current;}catch{/* inspect prior */}
  verifyOrder(current,expectedPrior,prior);
  const oldUids=new Set(expectedPrior.line_items.map(l=>l.uid)),additions=expectedNext.line_items.filter(l=>!oldUids.has(l.uid));
  const key=await venueIdempotencyKey('append',orderId,current.version,additions.map(l=>l.uid));
  await call('/orders/'+segment(orderId),'PUT',{idempotency_key:key,order:{location_id:locationId,version:current.version,line_items:additions}});
  return verifyOrder(await getOrder(orderId),expectedNext,next);
 }
 async function createDraft({plan,customerId,orderId,dueDate,authorization}={}){
  write();
  const p=checked(plan);
  if(authorization?.verified!==true||authorization.accountId!==p.accountId||authorization.customerId!==customerId||authorization.frozen!==true||authorization.termsConfirmed!==true||!['SHARE_MANUALLY','EMAIL'].includes(authorization.deliveryMethod)||(authorization.deliveryMethod==='EMAIL'&&(autoEmailAccount!==p.accountId||!validVenueEmailHash(authorization.recipientEmailHash)))||authorization.dueDate!==dueDate||!approvedMethods(authorization.acceptedPaymentMethods)||dueDate<venueWeek(p.periodStart).close||venueWeek(dueDate).start<venueWeek(p.periodStart).close)return error();
  const expected=await expectedOrder(p,locationId,customerId),order=verifyOrder(await getOrder(orderId),expected,p);
  if(authorization.deliveryMethod==='EMAIL')await verifyAccount(customerId,{recipientEmailHash:authorization.recipientEmailHash});
  const request={idempotency_key:await venueIdempotencyKey('invoice',p.accountId,p.periodStart),invoice:{
   location_id:locationId,order_id:order.id,primary_recipient:{customer_id:customerId},title:'Transportation Services | '+p.periodStart+'–'+p.periodEnd,
   delivery_method:authorization.deliveryMethod,accepted_payment_methods:paymentMethods,store_payment_method_enabled:false,
   payment_requests:[{request_type:'BALANCE',due_date:dueDate,automatic_payment_source:'NONE',tipping_enabled:false}]
  }};
  const result=(await call('/invoices','POST',request)).invoice;
  if(!valid(result?.id))return error();
  return verifyInvoice(await getInvoice(result.id),order,p,dueDate,{deliveryMethod:authorization.deliveryMethod,recipientEmailHash:authorization.recipientEmailHash});
 }
 async function publishReviewed({plan,customerId,orderId,invoiceId,dueDate,expectedVersion,approval}={}){
  write();
  const p=checked(plan);
  if(!actor(approval?.actor)||!(approval.explicitPublish===true||approval.automaticWeeklyEmail===true&&approval.deliveryMethod==='EMAIL'&&autoEmailAccount===p.accountId)||approval.termsConfirmed!==true||!['SHARE_MANUALLY','EMAIL'].includes(approval.deliveryMethod)||(approval.deliveryMethod==='EMAIL'&&!validVenueEmailHash(approval.recipientEmailHash))||approval.invoiceId!==invoiceId||approval.invoiceVersion!==expectedVersion||approval.totalCents!==p.totalCents||approval.accountId!==p.accountId||approval.customerId!==customerId||approval.periodStart!==p.periodStart||approval.dueDate!==dueDate||!approvedMethods(approval.acceptedPaymentMethods)||!whole(expectedVersion))return error();
  const order=verifyOrder(await getOrder(orderId),await expectedOrder(p,locationId,customerId),p,{draftOnly:false});
  const delivery={deliveryMethod:approval.deliveryMethod,recipientEmailHash:approval.recipientEmailHash};
  const current=await verifyInvoice(await getInvoice(invoiceId),order,p,dueDate,{draftOnly:false,...delivery});
  // A lost publish response must never cause a second publish attempt.
  if(current.status!=='DRAFT'){
   if(current.version>expectedVersion&&['UNPAID','PARTIALLY_PAID','PAID','PAYMENT_PENDING'].includes(current.status))return {status:'already_published',invoiceId,version:current.version};
   return error();
  }
  if(order.state!=='OPEN'||current.version!==expectedVersion)return error();
  await verifyInvoice(current,order,p,dueDate,delivery);
  if(approval.deliveryMethod==='EMAIL')await verifyAccount(customerId,{recipientEmailHash:approval.recipientEmailHash});
  await call('/invoices/'+segment(invoiceId)+'/publish','POST',{version:expectedVersion,idempotency_key:await venueIdempotencyKey('publish',invoiceId,expectedVersion)});
  const after=await verifyInvoice(await getInvoice(invoiceId),order,p,dueDate,{draftOnly:false,...delivery});
  if(after.version<=expectedVersion||!['UNPAID','PARTIALLY_PAID','PAID','PAYMENT_PENDING'].includes(after.status))return error();
  return {status:'published',invoiceId,version:after.version};
 }
 // Independently read the invoice, order, and every provider payment supplied
 // by a trusted event/reconciliation layer. Partial/credit/dispute discrepancies
 // never become a paid booking merely because an event claims success.
 async function reconcile({plan,customerId,orderId,invoiceId,dueDate,paymentIds,merchantId,eventMerchantId,verifyDisputes=false,deliveryMethod='SHARE_MANUALLY',recipientEmailHash}={}){
  const p=checked(plan);
  if(!valid(merchantId)||merchantId!==eventMerchantId)return error();
  const check=await verifyAccount(customerId,{reconciliation:verifyDisputes});
  if(check.merchantId!==merchantId)return error();
  const order=verifyOrder(await getOrder(orderId),await expectedOrder(p,locationId,customerId),p,{draftOnly:false});
  const invoice=await verifyInvoice(await getInvoice(invoiceId),order,p,dueDate,{draftOnly:false,deliveryMethod,recipientEmailHash});
  if(paymentIds===undefined)paymentIds=(order.tenders??[]).map(t=>t.payment_id??t.id);
  if(!Array.isArray(paymentIds)||paymentIds.length>500||new Set(paymentIds).size!==paymentIds.length)return error();
  let disputed=false;
  if(verifyDisputes){
   let cursor;for(let page=0;page<20;page++){
    const args={location_id:locationId,limit:'100',...(cursor?{cursor}:{})};
    const d=await call('/disputes?'+new URLSearchParams(args));
    if((d.disputes??[]).some(x=>paymentIds.includes(x.disputed_payment?.payment_id)))disputed=true;
    cursor=d.cursor;if(!cursor)break;if(page===19)return error();
   }
  }
  let paid=0,refunded=0;const references=[];
  for(const id of paymentIds){
   const v=(await call('/payments/'+segment(id))).payment;
   if(v?.id!==id||v.order_id!==orderId||v.location_id!==locationId||v.status!=='COMPLETED'||v.amount_money?.currency!=='USD'||!whole(v.amount_money.amount)||!money(v.total_money,v.amount_money.amount)||(v.tip_money&&!money(v.tip_money,0))||(v.refunded_money&&(!whole(v.refunded_money.amount)||v.refunded_money.currency!=='USD'||v.refunded_money.amount>v.amount_money.amount)))return error();
   paid+=v.amount_money.amount;refunded+=v.refunded_money?.amount??0;if(!whole(paid)||!whole(refunded))return error();
   references.push({id,amountCents:v.amount_money.amount,refundedCents:v.refunded_money?.amount??0});
  }
  const completed=invoice.payment_requests[0].total_completed_amount_money.amount;
  const net=paid-refunded;
  const review=disputed||refunded>0||paid!==completed||paid>p.totalCents||!['UNPAID','PARTIALLY_PAID','PAID'].includes(invoice.status)||(invoice.status==='PAID'&&net!==p.totalCents)||(invoice.status!=='PAID'&&net===p.totalCents);
  return {status:review?'review':net===p.totalCents?'paid':net?'partial':'outstanding',totalCents:p.totalCents,paidCents:paid,refundedCents:refunded,outstandingCents:Math.max(0,p.totalCents-net),references};
 }
 return Object.freeze({verifyAccount,inspectVenueWeek,verifyPermissions,createOrder,appendOrder,createDraft,publishReviewed,reconcile});
}
export function createProductionVenueInvoiceTransport(env,fetcher){
 return createSquareVenueInvoices({environment:'production',accessToken:env.SQUARE_LIVE_ACCESS_TOKEN,locationId:env.SQUARE_LIVE_LOCATION_ID,apiVersion:env.SQUARE_LIVE_API_VERSION,liveEnabled:env.EXCURSION_VENUE_BILLING_LIVE_ENABLED==='true',autoEmailAccount:env.EXCURSION_VENUE_AUTO_EMAIL_ACCOUNT,fetcher});
}
