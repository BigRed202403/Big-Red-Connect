// Durable private weekly provider outbox. Uses the same coordinator SQLite storage.
// All external calls are outside transactions; persist the exact operation first.
// This module is intentionally not mounted until production routes/permissions,
// scheduler, event verification and authorized operator UI are accepted.
import {assertCollectiblePaymentReference} from './legacy-payment-reference-guard.mjs';
import {venueBatch,venueWeek,centralServiceDate,autoVenueSendWindow,validVenueEmailHash} from './venue-billing.mjs';
const rows=(sql,q,...a)=>sql.exec(q,...a).toArray();
const allowedActor=a=>a?.role==='owner'&&typeof a.id==='string'&&a.id.trim().length>0;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const validTime=v=>Number.isSafeInteger(v)&&v>=0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const retryMs=30*60*1000;
const fail=()=>{throw Error('Venue outbox requires review')};
export class VenueInvoiceOutbox{
 constructor({storage,receivables,provider,clock=Date.now}={}){
  if(!storage?.sql||typeof storage.transactionSync!=='function'||typeof receivables?.freeze!=='function'||typeof provider?.createOrder!=='function'||typeof provider.appendOrder!=='function'||typeof provider.createDraft!=='function')return fail();
  this.storage=storage;this.sql=storage.sql;this.receivables=receivables;this.provider=provider;this.clock=clock;this.running=new Set();
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_invoice_events (event_id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, merchant_id TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_invoice_outbox (account_id TEXT NOT NULL, period_start TEXT NOT NULL, state TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(account_id,period_start))');
 }
 #get(a,p){
  const r=rows(this.sql,'SELECT record FROM venue_invoice_outbox WHERE account_id=? AND period_start=?',a,p)[0];return r?JSON.parse(r.record):null;
 }
 #put(record){
  this.sql.exec('INSERT INTO venue_invoice_outbox VALUES (?,?,?,?) ON CONFLICT(account_id,period_start) DO UPDATE SET state=excluded.state,record=excluded.record',record.accountId,record.periodStart,record.state,JSON.stringify(record));
 }
 #plan(a,p){
  const r=rows(this.sql,"SELECT record FROM venue_receivables WHERE account_id=? AND period_start=? AND state IN ('unbilled','frozen') ORDER BY booking_id",a,p).map(x=>JSON.parse(x.record));
  return r.length?venueBatch({accountId:a,periodStart:p,receivables:r}):null;
 }
 read(actor,a,p){
  if(!allowedActor(actor)||!id(a)||venueWeek(p).start!==p)return null;
  const r=this.#get(a,p),plan=this.#plan(a,p);
  if(!r&&!plan)return null;
  return {accountId:a,periodStart:p,totalCents:plan?.totalCents??0,count:plan?.lines.length??0,state:r?.state??'unbilled',orderId:r?.orderId??null,invoiceId:r?.invoiceId??null,invoiceVersion:r?.invoiceVersion??null,dueDate:r?.terms?.dueDate??r?.pending?.terms?.dueDate??null,deliveryMethod:r?.terms?.deliveryMethod??r?.pending?.terms?.deliveryMethod??null,pendingSync:!!r?.pending,reviewRequired:r?.state==='review',paidCents:r?.paidCents??0,refundedCents:r?.refundedCents??0};
 }
 async handleEvent({actor,event,accountFor,merchantFor}){
  if(!allowedActor(actor)||!event?.id||!event.invoiceId||!event.merchantId)return fail();
  const existing=rows(this.sql,'SELECT invoice_id,merchant_id FROM venue_invoice_events WHERE event_id=?',event.id)[0];
  if(existing){if(existing.invoice_id!==event.invoiceId||existing.merchant_id!==event.merchantId)return fail();return {status:'duplicate'};}
  const r=rows(this.sql,"SELECT record FROM venue_invoice_outbox WHERE json_extract(record,'$.invoiceId')=?",event.invoiceId)[0];if(!r)return {status:'ignored'};
  const v=JSON.parse(r.record),account=accountFor(v.accountId);if(!account||account.customerId!==v.customerId)return fail();
  const merchant=await merchantFor(account.customerId);if(merchant!==event.merchantId)return fail();
  const result=await this.reconcile({actor,accountId:v.accountId,periodStart:v.periodStart,customerId:v.customerId,merchantId:merchant});
  if(['review_pending','busy'].includes(result.status))return result;
  this.sql.exec('INSERT OR IGNORE INTO venue_invoice_events VALUES (?,?,?)',event.id,event.invoiceId,event.merchantId);
  return result;
 }
 list(actor){
  if(!allowedActor(actor))return fail();
  return rows(this.sql,'SELECT DISTINCT account_id,period_start FROM venue_receivables ORDER BY period_start DESC LIMIT 200').map(x=>this.read(actor,x.account_id,x.period_start));
 }
 // Do not automatically close a week with an unjournaled pickup or late/review line.
 autoReady(accountId,periodStart){
  if(rows(this.sql,"SELECT booking_id FROM venue_receivables WHERE account_id=? AND period_start=? AND state='review' LIMIT 1",accountId,periodStart).length)return false;
  const pending=rows(this.sql,"SELECT a.service_start_ms FROM venue_payer_approvals a LEFT JOIN venue_receivables r ON r.booking_id=a.booking_id WHERE r.booking_id IS NULL AND a.service_start_ms IS NOT NULL AND json_extract(a.approval,'$.accountId')=? LIMIT 501",accountId);
  return pending.length<501&&!pending.some(r=>venueWeek(centralServiceDate(r.service_start_ms)).start===periodStart);
 }
 async publish({actor,accountId,periodStart,customerId,invoiceId,expectedVersion,totalCents,explicitPublish,automaticWeeklyEmail=false,autoEmailRecipientHash}={}){
  if(!allowedActor(actor)||(!automaticWeeklyEmail&&explicitPublish!==true)||(automaticWeeklyEmail&&(!validVenueEmailHash(autoEmailRecipientHash)||explicitPublish===true)))return fail();
  const key=accountId+'|'+periodStart;if(this.running.has(key))return {status:'busy'};this.running.add(key);
  try{
   const now=this.clock();
   const r=this.storage.transactionSync(()=>{
    const v=this.#get(accountId,periodStart);
    if(!v||v.customerId!==customerId||v.invoiceId!==invoiceId||v.invoiceVersion!==expectedVersion||v.syncedPlan.totalCents!==totalCents||!['draft','publish_pending'].includes(v.state)||v.terms?.termsConfirmed!==true)return fail();
    if(automaticWeeklyEmail&&(!autoVenueSendWindow(periodStart,now)||v.terms.deliveryMethod!=='EMAIL'||v.terms.recipientEmailHash!==autoEmailRecipientHash||!this.autoReady(accountId,periodStart)||!same(this.#plan(accountId,periodStart),v.syncedPlan)))return fail();
    const approval={actor,...(automaticWeeklyEmail?{automaticWeeklyEmail:true}:{explicitPublish:true}),...v.terms,invoiceId,invoiceVersion:expectedVersion,totalCents,accountId,customerId,periodStart};
    if(v.pending){if(v.pending.kind!=='publish'||!same(v.pending.approval,approval)||now-v.pending.preparedAt>retryMs)return fail();}
    else{if(v.terms.dueDate!==centralServiceDate(now))return fail();v.pending={kind:'publish',approval,preparedAt:now};v.state='publish_pending';this.#put(v);}
    return v;
   });
   const result=await this.provider.publishReviewed({plan:r.syncedPlan,customerId,orderId:r.orderId,invoiceId,dueDate:r.terms.dueDate,expectedVersion,approval:r.pending.approval});
   return this.storage.transactionSync(()=>{
    const v=this.#get(accountId,periodStart);
    if(!same(v.pending,r.pending)||!['published','already_published'].includes(result?.status)||result.invoiceId!==invoiceId||result.version<=expectedVersion)return fail();
    v.state='outstanding';v.invoiceVersion=result.version;v.pending=null;this.#put(v);return {status:v.state};
   });
  }catch{return {status:'review_pending'}}finally{this.running.delete(key)}
 }
 async reconcile({actor,accountId,periodStart,customerId,merchantId}={}){
  if(!allowedActor(actor))return fail();const key=accountId+'|'+periodStart;
  if(this.running.has(key))return {status:'busy'};this.running.add(key);
  try{
   const r=this.#get(accountId,periodStart);
   if(!r||r.customerId!==customerId||!r.invoiceId||!r.terms||!['outstanding','partial','paid','review'].includes(r.state)||r.pending)return fail();
   const result=await this.provider.reconcile({plan:r.syncedPlan,customerId,orderId:r.orderId,invoiceId:r.invoiceId,dueDate:r.terms.dueDate,merchantId,eventMerchantId:merchantId,verifyDisputes:true,deliveryMethod:r.terms.deliveryMethod,recipientEmailHash:r.terms.recipientEmailHash});
   return this.storage.transactionSync(()=>{
    const v=this.#get(accountId,periodStart);
    if(!same(v,r)||!['paid','partial','outstanding','review'].includes(result.status)||result.totalCents!==r.syncedPlan.totalCents||!Array.isArray(result.references))return fail();
    for(const ref of result.references){
     const old=rows(this.sql,'SELECT invoice_id FROM venue_invoice_payment_refs WHERE reference=?',ref.id)[0];
     if(old){if(old.invoice_id!==r.invoiceId)return fail();}else{assertCollectiblePaymentReference(this.sql,ref.id);this.sql.exec('INSERT INTO venue_invoice_payment_refs VALUES (?,?)',ref.id,r.invoiceId);}
    }
    let state=result.status;
    if(state==='paid'&&(result.paidCents!==r.syncedPlan.totalCents||result.refundedCents!==0||result.outstandingCents!==0))state='review';
    for(const line of r.syncedPlan.lines){
     const old=rows(this.sql,'SELECT invoice_id FROM venue_invoice_allocations WHERE booking_id=?',line.bookingId)[0];
     if(old&&old.invoice_id!==r.invoiceId)return fail();
     this.sql.exec('INSERT INTO venue_invoice_allocations VALUES (?,?,?,?) ON CONFLICT(booking_id) DO UPDATE SET state=excluded.state,allocated_cents=excluded.allocated_cents',line.bookingId,r.invoiceId,state,state==='paid'?line.fareCents:0);
    }
    v.state=state;v.paidCents=result.paidCents;v.refundedCents=result.refundedCents;this.#put(v);return {status:state};
   });
  }catch{
   this.storage.transactionSync(()=>{const v=this.#get(accountId,periodStart);if(v?.invoiceId&&!v.pending&&['outstanding','partial','paid','review'].includes(v.state)){v.state='review';this.#put(v);this.sql.exec("UPDATE venue_invoice_allocations SET state='review',allocated_cents=0 WHERE invoice_id=?",v.invoiceId);}});
   return {status:'review_pending'};
  }finally{this.running.delete(key)}
 }
 async #perform(r,customerId,terms){
  const p=r.pending,authorization={verified:true,accountId:r.accountId,customerId};
  if(!p||r.customerId!==customerId)return fail();
  if(p.kind==='create')return this.provider.createOrder({plan:p.plan,customerId,authorization});
  if(p.kind==='append')return this.provider.appendOrder({orderId:r.orderId,previousPlan:p.previousPlan,nextPlan:p.plan,customerId,authorization:{...authorization,invoiceLinked:false,frozen:false}});
  if(p.kind==='draft'){
   if(!terms||!same(p.terms,terms))return fail();
   return this.provider.createDraft({plan:p.plan,customerId,orderId:r.orderId,dueDate:p.terms.dueDate,authorization:{...p.terms,...authorization,frozen:true}});
  }
  return fail();
 }
 // Owner-protected or authorized internal worker invocation only; callers must
 // construct customerId and terms from private account configuration, not HTTP.
 async sync({actor,accountId,customerId,periodStart,close=false,terms}={}){
  if(!allowedActor(actor)||!id(accountId)||typeof customerId!=='string'||!customerId.trim()||venueWeek(periodStart).start!==periodStart)return fail();
  if(terms!==undefined){
   if(!terms||typeof terms!=='object'||Object.keys(terms).sort().join(',')!==(terms.deliveryMethod==='EMAIL'?'acceptedPaymentMethods,deliveryMethod,dueDate,recipientEmailHash,termsConfirmed':'acceptedPaymentMethods,deliveryMethod,dueDate,termsConfirmed')||(terms.deliveryMethod==='EMAIL'&&!validVenueEmailHash(terms.recipientEmailHash)))return fail();
   const {termsConfirmed,deliveryMethod,dueDate,acceptedPaymentMethods,recipientEmailHash}=terms;
   terms={termsConfirmed,deliveryMethod,dueDate,acceptedPaymentMethods,...(deliveryMethod==='EMAIL'?{recipientEmailHash}:{})};
  }
  const key=accountId+'|'+periodStart,now=this.clock();
  if(!validTime(now)||close&&centralServiceDate(now)<venueWeek(periodStart).close)return fail();
  if(this.running.has(key))return {status:'busy'};
  this.running.add(key);
  try{
   let r=this.storage.transactionSync(()=>{
    const old=this.#get(accountId,periodStart),p=this.#plan(accountId,periodStart);
    if(!p)return null;
    if(old&&old.customerId!==customerId)return fail();
    const v=old??{accountId,periodStart,customerId,state:'unbilled',orderId:null,syncedPlan:null,invoiceId:null,pending:null};
    if(v.state==='review'||v.invoiceId)return v;
    if(v.pending){
     if(now-v.pending.preparedAt>retryMs||now<v.pending.preparedAt){v.state='review';this.#put(v);}
     return v;
    }
    if(!v.orderId)v.pending={kind:'create',plan:p,preparedAt:now};
    else if(!same(v.syncedPlan,p))v.pending={kind:'append',previousPlan:v.syncedPlan,plan:p,preparedAt:now};
    if(v.pending){v.state='sync_pending';this.#put(v);}
    return v;
   });
   if(!r)return {status:'empty'};
   if(r.state==='review'||r.invoiceId)return {status:r.state};
   if(r.pending?.kind!=='draft'&&r.pending){
    const result=await this.#perform(r,customerId);
    r=this.storage.transactionSync(()=>{
     const v=this.#get(accountId,periodStart);
     if(!v||!same(v.pending,r.pending)||typeof result?.id!=='string'||(v.orderId&&v.orderId!==result.id))return fail();
     v.orderId=result.id;v.syncedPlan=v.pending.plan;v.pending=null;v.state='order_open';this.#put(v);return v;
    });
   }
   if(!close)return {status:r.state};
   if(terms?.termsConfirmed!==true||!['SHARE_MANUALLY','EMAIL'].includes(terms.deliveryMethod)||typeof terms.dueDate!=='string'||!terms.acceptedPaymentMethods)return {status:'terms_pending'};
   if(terms.deliveryMethod==='EMAIL'&&(!autoVenueSendWindow(periodStart,now)||!this.autoReady(accountId,periodStart)))return {status:'review_pending'};
   // If local lines arrived while the provider call was in flight, sync them
   // before freezing. Never mutate the linked order or create another invoice.
   if(!r.pending&&!same(r.syncedPlan,this.#plan(accountId,periodStart)))return {status:'sync_pending'};
   const frozen=r.pending?.kind==='draft'?r.pending.plan:this.receivables.freeze({actor,accountId,periodStart,now});
   if(!frozen||!same(r.syncedPlan,frozen)){
    this.storage.transactionSync(()=>{const v=this.#get(accountId,periodStart);v.state='review';this.#put(v)});return {status:'review'};
   }
   // This persists an exact draft request before any provider mutation.
   r=this.storage.transactionSync(()=>{
    const v=this.#get(accountId,periodStart);
    if(v.invoiceId||v.state==='review')return v;
    if(!v.pending){v.pending={kind:'draft',plan:frozen,terms,preparedAt:now};v.state='draft_pending';this.#put(v);}
    else if(v.pending.kind!=='draft'||!same(v.pending.plan,frozen)||!same(v.pending.terms,terms))return fail();
    return v;
   });
   if(r.invoiceId||r.state==='review')return {status:r.state};
   const invoice=await this.#perform(r,customerId,terms);
   return this.storage.transactionSync(()=>{
    const v=this.#get(accountId,periodStart);
    if(!same(v.pending,r.pending)||typeof invoice?.id!=='string'||invoice.status!=='DRAFT'||!Number.isSafeInteger(invoice.version))return fail();
    v.invoiceId=invoice.id;v.invoiceVersion=invoice.version;v.state='draft';v.terms=v.pending.terms;v.pending=null;this.#put(v);
    return {status:'draft',invoiceId:v.invoiceId,version:v.invoiceVersion};
   });
  }catch{return {status:'review_pending'}}finally{this.running.delete(key);}
 }
}
