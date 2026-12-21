import {sharedLedgerOwnerAuthorized} from './shared-payment-production-gate.mjs';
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
 case 'manual':return exact(b,[...revision,'purpose','method','reference','amountCents','confirmedReceived','alternateApproved','establishedCustomer','goodPaymentStanding'])&&rev&&['reservation','balance','tip'].includes(b.purpose)&&['cash','venmo','cash_app'].includes(b.method)&&ref(b.reference)&&amount(b.amountCents)&&b.confirmedReceived===true&&['alternateApproved','establishedCustomer','goodPaymentStanding'].every(k=>typeof b[k]==='boolean');
 case 'square_begin':return exact(b,[...base,'attemptId','expectedRevision','purpose','amountCents'])&&attempt(b.attemptId)&&whole(b.expectedRevision)&&['reservation','balance'].includes(b.purpose)&&amount(b.amountCents);
 case 'square_inspect':case 'square_recover':case 'square_close':return exact(b,[...base,'attemptId'])&&attempt(b.attemptId);
 case 'manual_refund':return exact(b,[...revision,'paymentReference','reference','amountCents','confirmedReturned'])&&rev&&ref(b.paymentReference)&&ref(b.reference)&&amount(b.amountCents)&&b.confirmedReturned===true;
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
 const view=()=>{
  const payment=c.storage.transactionSync(()=>sharedPaymentView(c.sql,bookingId,clock(),{owner:true,force:true}));
  if(!payment)throw Error('Booking unavailable');
  const active=c.sql.exec("SELECT attempt_id,state,checkout FROM shared_square_checkouts WHERE booking_id=? AND state IN ('prepared','submitted','created','closing','late') LIMIT 1",bookingId).toArray()[0];
  return {payment,legacyRecoveryRequired:!active&&payment.issues.includes('provider_requires_reconciliation'),checkout:active?{attemptId:active.attempt_id,state:active.state,...(active.state==='created'&&active.checkout?{url:JSON.parse(active.checkout).url}:{})}:null};
 };
 if(b.action==='read')return view();
 // Every write is subject to the coordinator's existing durable claim, revision,
 // provider verification, and reference uniqueness checks.
 await c.scheduleNotices();await c.scheduleProjection();
 const input={...b,commandId:'shared-owner:'+b.commandId,actor};
 if(b.action==='reservation_terms')c.configureStandardReservation(input,clock());
 else if(b.action==='manual'){
  if(b.purpose==='reservation')c.recordSharedReservation(input,clock());
  else if(b.purpose==='balance')c.recordAcknowledgedSharedBalance(input,clock());
  else c.recordSharedTip(input,clock());
 }else if(b.action==='manual_refund')c.recordSharedManualRefund(input,clock());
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
   if(result.status==='paid')c.applyVerifiedSharedSquareReceipt({attemptId,payment:result.payment,actor},clock());
  }
 }
 try{await c.flushProjection()}catch{}
 return view();
}
