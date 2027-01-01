import {venuePaymentReview} from './venue-billing.mjs';
import {runSharedRefund} from './production-refunds.mjs';
import {readCoordinatorPaymentHistory} from './coordinator-payment-history.mjs';
import {safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
import {sharedLedgerEnabled,sharedLedgerOwnerAuthorized,alternateApprovalEnabled,alternatePaymentDestinations} from './shared-payment-production-gate.mjs';
import {sharedPaymentView} from './shared-payment-view.mjs';
export const SHARED_PAYMENT_PATH='/secure-admin/driver/shared-payment';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const command=v=>id(v)&&v.length<=80;
const attempt=v=>id(v)&&v.length<=36;
const ref=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=200;
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const amount=v=>whole(v)&&v>0;
const exact=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k));
const base=['action','bookingId'], revision=[...base,'commandId','expectedRevision'];
export function validSharedPaymentCommand(b){
 if(!id(b?.bookingId))return false;
 const rev=command(b.commandId)&&whole(b.expectedRevision);
 switch(b.action){
 case 'read':return exact(b,base);
 case 'reservation_terms':return exact(b,[...revision,'reservationRequiredCents'])&&rev&&whole(b.reservationRequiredCents);
 case 'alternate_approve':return exact(b,[...revision,'purpose','method','amountCents','establishedCustomer','goodPaymentStanding'])&&rev&&['reservation','balance'].includes(b.purpose)&&['cash','venmo','cash_app'].includes(b.method)&&amount(b.amountCents)&&typeof b.establishedCustomer==='boolean'&&typeof b.goodPaymentStanding==='boolean';
 case 'alternate_no_transfer':return exact(b,[...revision,'confirmedNoTransfer'])&&rev&&b.confirmedNoTransfer===true;
 case 'manual':return exact(b,[...revision,'purpose','method','reference','amountCents','confirmedReceived','alternateApproved','establishedCustomer','goodPaymentStanding'])&&rev&&['reservation','balance','tip'].includes(b.purpose)&&['cash','venmo','cash_app'].includes(b.method)&&ref(b.reference)&&amount(b.amountCents)&&b.confirmedReceived===true&&['alternateApproved','establishedCustomer','goodPaymentStanding'].every(k=>typeof b[k]==='boolean');
 case 'square_begin':return exact(b,[...base,'attemptId','expectedRevision','purpose','amountCents'])&&attempt(b.attemptId)&&whole(b.expectedRevision)&&['reservation','balance'].includes(b.purpose)&&amount(b.amountCents);
 case 'square_inspect':case 'square_recover':case 'square_close':return exact(b,[...base,'attemptId'])&&attempt(b.attemptId);
 case 'manual_refund':return exact(b,[...revision,'paymentReference','reference','amountCents','confirmedReturned'])&&rev&&ref(b.paymentReference)&&ref(b.reference)&&amount(b.amountCents)&&b.confirmedReturned===true;
 case 'square_refund_submit':return exact(b,[...revision,'paymentReference','confirmed'])&&rev&&ref(b.paymentReference)&&b.confirmed===true;
 case 'square_refund_verify':return exact(b,[...revision,'paymentReference','reference','amountCents'])&&rev&&ref(b.paymentReference)&&ref(b.reference)&&amount(b.amountCents);
 default:return false;
 }
}
const response=(b,status)=>Response.json(b,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export function createProductionSharedPaymentHost({origin,authenticate,dispatch}={}){
 return async(req,env)=>{
  const u=new URL(req.url);
  if(env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_SHARED_LEDGER_ENABLED!=='true'||env.EXCURSION_SHARED_LEDGER_READY!=='true'||u.origin!==origin||u.pathname!==SHARED_PAYMENT_PATH||u.search)return response({error:'not found'},404);
  if(req.method!=='POST')return response({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin||req.headers.get('Sec-Fetch-Site')==='cross-site')return response({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return response({error:'unauthorized'},401)}
  if(!sharedLedgerOwnerAuthorized(env,actor))return response({error:'unauthorized'},401);
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4096){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
   b=JSON.parse(s);if(!validSharedPaymentCommand(b))throw Error();
  }catch{return response({error:'invalid payment command'},400)}
  try{return response(await dispatch(actor,b),200)}catch{return response({error:'payment requires review'},409)}
 };
}
export async function runProductionSharedPayment({env,coordinator:c,actor,b,clock=Date.now}){
 if(env?.EXCURSION_ENVIRONMENT!=='production'||!sharedLedgerOwnerAuthorized(env,actor)||!validSharedPaymentCommand(b))throw Error('Unavailable');
 const bookingId=b.bookingId;
 // Sponsor records are never rider-collectible. Route their read-only
 // review through the actual venue journal and block all passenger actions
 // before any notice, projection or provider request is scheduled.
 const venue=c.storage.transactionSync(()=>venuePaymentReview(c.sql,bookingId));
 if(venue){
  if(b.action!=='read')throw Error('Venue-sponsored payment requires venue reconciliation');
  return {payment:venue,refundAttempt:null,lateReceipt:null,legacyRecoveryRequired:false,checkout:null};
 }
 const view=()=>{
  const payment=c.storage.transactionSync(()=>sharedPaymentView(c.sql,bookingId,clock(),{owner:true,force:true,alternateEnabled:alternateApprovalEnabled(env),alternateDestinations:alternatePaymentDestinations(env)??{}}));
  if(!payment)throw Error('Booking unavailable');
  const active=c.sql.exec("SELECT attempt_id,state,checkout FROM shared_square_checkouts WHERE booking_id=? AND state IN ('prepared','submitted','created','closing','late') LIMIT 1",bookingId).toArray()[0];
  const refund=c.sql.exec("SELECT payment_id,amount_cents,state FROM shared_refund_attempts WHERE booking_id=? AND state!='APPLIED'",bookingId).toArray()[0];
  const late=c.sql.exec("SELECT reference,intent FROM shared_square_checkouts WHERE booking_id=? AND state='late' LIMIT 1",bookingId).toArray()[0];
  return {payment,refundAttempt:refund?{paymentReference:refund.payment_id,amountCents:refund.amount_cents,state:refund.state}:null,lateReceipt:late?{paymentReference:late.reference,amountCents:JSON.parse(late.intent).amountCents}:null,legacyRecoveryRequired:!active&&payment.issues.includes('provider_requires_reconciliation'),checkout:active?{attemptId:active.attempt_id,state:active.state,...(active.state==='created'&&active.checkout?{url:JSON.parse(active.checkout).url}:{})}:null};
 };
 if(b.action==='read')return view();
 // Every write is subject to the coordinator's existing durable claim, revision,
 // provider verification, and reference uniqueness checks.
 await c.scheduleNotices();await c.scheduleProjection();
 let verificationResult=null;
 const input={...b,commandId:'shared-owner:'+b.commandId,actor};
 if(b.action==='reservation_terms')c.configureStandardReservation(input,clock());
 else if(b.action==='alternate_approve')c.approveAlternatePayment(input,clock());
 else if(b.action==='alternate_no_transfer')c.reconcileAlternateNoTransfer(input,clock());
 else if(b.action==='manual'){
  if(b.purpose==='reservation')c.recordSharedReservation(input,clock());
  else if(b.purpose==='balance')c.recordAcknowledgedSharedBalance(input,clock());
  else c.recordSharedTip(input,clock());
 }else if(b.action==='manual_refund')c.recordSharedManualRefund(input,clock());
 else if(b.action==='square_refund_submit')await runSharedRefund({env,coordinator:c,actor,bookingId,paymentReference:b.paymentReference,expectedRevision:b.expectedRevision,clock});
 else if(b.action==='square_refund_verify')await c.verifySharedSquareRefund(input,clock());
 else{
  const attemptId=b.attemptId;
  if(b.action==='square_begin')c.beginSharedSquareCheckout({bookingId,attemptId,expectedRevision:b.expectedRevision,purpose:b.purpose,amountCents:b.amountCents,bookingReference:'p-'+attemptId,idempotencyKey:'p-'+attemptId,actor},clock());
  const row=c.sharedSquare.get(attemptId);if(row?.booking_id!==bookingId)throw Error('Checkout unavailable');
  const transport=c.sharedSquareTransport(attemptId);
  if(b.action==='square_begin'&&row.state==='prepared')await c.createSharedSquareLink({attemptId,actor},clock(),transport);
  else if(b.action==='square_recover')await c.recoverSharedSquareLink({attemptId,actor},clock(),transport);
  else if(b.action==='square_close')await c.closeSharedSquareLink({attemptId,actor},clock(),transport);
  else if(b.action==='square_inspect'&&['created','closing'].includes(row.state)){
   const inspect=row.purpose==='reservation'?transport.inspectReservation:transport.inspectBalance;
   const result=await inspect(row.intent,row.checkout);
   if(result.status==='paid'){const applied=c.applyVerifiedSharedSquareReceipt({attemptId,payment:result.payment,actor},clock());verificationResult=applied.applied?'receipt_verified':'review_required'}
   else verificationResult=result.status==='cancelled_no_tender'?'closed_no_tender':'unpaid_or_pending';
  }
 }
 try{await c.flushProjection()}catch{}
 return {...view(),...(verificationResult?{verificationResult}:{})};
}

// Existing Rider Hub routes delegate only bookings with actual shared ledger evidence.
export async function runOwnedSharedCheckout({env,coordinator:c,actor,bookingId,purpose,action,clock=Date.now,kind}){
 if(env?.EXCURSION_ENVIRONMENT!=='production'||!sharedLedgerEnabled(env)||actor?.role!=='rider')return null;
 if(!id(bookingId)||!['open','verify'].includes(action))return {status:'unavailable'};
 const context=c.readOwnedContext(bookingId,actor);
 if(!context||(kind==='standard')!==(context.booking.kind==='standard'))return {status:'unavailable'};
 const payment=c.readSharedRiderPayment(bookingId,actor,clock());if(!payment)return null;
 if(payment.alternatePayment)return {status:'review_required'};
 try{
  const active=c.sql.exec("SELECT attempt_id,purpose,state FROM shared_square_checkouts WHERE booking_id=? AND state IN ('prepared','submitted','created','closing','late') LIMIT 1",bookingId).toArray()[0];
  let attemptId=active?.attempt_id;
  const selected=purpose??active?.purpose??(payment.reservationDueCents?'reservation':'balance');
  if(!['reservation','balance'].includes(selected)||active&&active.purpose!==selected)return {status:'review_required'};
  const success=kind!=='standard'&&selected==='reservation'?'confirmed':'paid_in_full';
  if(!active){
   if(action==='verify')return {status:payment.refundDueCents>0?'review_required':payment.status==='paid'||payment.status==='deposit_received'&&selected==='reservation'?success:'pending_review'};
   const amountCents=selected==='reservation'?payment.reservationDueCents:payment.balanceDueCents;
   if(payment.status==='review_required'||!amount(amountCents))return {status:'review_required'};
   attemptId=crypto.randomUUID();
   c.beginSharedSquareCheckout({bookingId,attemptId,expectedRevision:payment.revision,purpose:selected,amountCents,bookingReference:'p-'+attemptId,idempotencyKey:'p-'+attemptId,actor},clock());
  }
  await c.scheduleNotices();await c.scheduleProjection();
  const transport=c.sharedSquareTransport(attemptId);
  let row=c.sharedSquare.get(attemptId);
  if(row.state==='prepared'&&action==='open'){
   await c.createSharedSquareLink({attemptId,actor},clock(),transport);row=c.sharedSquare.get(attemptId);
  }
  if(row.state==='submitted'){
   if(!c.reserveHostedVerification(bookingId,selected,clock()))return {status:'pending_review'};
   await c.recoverSharedSquareLink({attemptId,actor},clock(),transport);row=c.sharedSquare.get(attemptId);
  }
  if(action==='open'&&row.state==='created'){
   const h=readCoordinatorPaymentHistory(c.sql,bookingId,clock(),attemptId);
   if(!h?.tracked||h.terminal||h.reviewRequired||!(selected==='reservation'?h.reservationOpen:h.balanceOpen)||row.intent.amountCents>h.collectibleCents||!safeHostedCheckoutLink(row.checkout.url,'production'))return {status:'review_required'};
   return {status:'created',url:row.checkout.url};
  }
  if(action==='verify'&&['created','closing'].includes(row.state)){
   if(!c.reserveHostedVerification(bookingId,selected,clock()))return {status:'pending_review'};
   const inspect=selected==='reservation'?transport.inspectReservation:transport.inspectBalance;
   const result=await inspect(row.intent,row.checkout);
   if(result.status!=='paid')return {status:'pending_review'};
   const applied=c.applyVerifiedSharedSquareReceipt({attemptId,payment:result.payment,actor},clock());
   try{await c.flushProjection()}catch{}
   if(!applied.applied)return {status:'review_required'};
   const latest=c.readSharedRiderPayment(bookingId,actor,clock());
   return {status:latest.refundDueCents>0?(kind==='standard'?'review_required':'refund_pending'):latest.status==='review_required'?'review_required':(selected==='reservation'?latest.reservationDueCents:latest.balanceDueCents)===0?success:'pending_review'};
  }
  return {status:'review_required'};
 }catch{return {status:'review_required'}}
}
