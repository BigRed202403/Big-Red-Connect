import {createLiveSquareHostedCheckout,safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
import {createHostedCheckoutWorkflow,createHostedCheckoutRecovery} from './hosted-checkout-intents.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const enabled=e=>e?.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_LIVE_PAYMENTS_READY==='true'&&e.EXCURSION_LIVE_PAYMENT_ENABLED==='true'&&e.EXCURSION_SHARED_DISPATCH_READY==='true';
export async function runOwnedHostedPayment({env,coordinator,actor,bookingId,purpose,action,now=Date.now,squareFactory=createLiveSquareHostedCheckout}={}){
 // Ownership is checked before even constructing the live provider adapter.
 if(!enabled(env)||actor?.role!=='rider'||!id(actor.id)||!id(bookingId)||!['reservation','balance'].includes(purpose)||!['open','verify'].includes(action))return {status:'unavailable'};
 const context=coordinator.readOwnedContext(bookingId,actor);
 if(!context||context.booking?.kind==='standard')return {status:'unavailable'};
 const ledger=purpose==='reservation'?coordinator.hostedCheckout:coordinator.hostedBalance;
 const begin=purpose==='reservation'?coordinator.beginHostedReservation.bind(coordinator):coordinator.beginHostedBalance.bind(coordinator);
 const finalize=purpose==='reservation'?coordinator.finalizeHostedReservation.bind(coordinator):coordinator.finalizeHostedBalance.bind(coordinator);
 const eligible=()=>begin({bookingId,actor},now());
 try{
  const current=ledger.get(bookingId);
  if(action==='open'){
   if(current?.state==='submitted'||current?.state==='verified'||current?.closeState)return {status:'review_required'};
   // Re-read the canonical hold/final fare before provider I/O; the durable
   // prepared intent fixes the price and idempotency key.
   await eligible();
   const square=squareFactory({env,purpose});
   const workflow=createHostedCheckoutWorkflow({ledger,square,beginEligible:eligible});
   const checkout=await workflow.create(bookingId);
   await eligible();
   if(!safeHostedCheckoutLink(checkout.url,'production'))return {status:'review_required'};
   return {status:'created',url:checkout.url};
  }
  if(!current||!['created','verified'].includes(current.state))return {status:'review_required'};
  if(!coordinator.reserveHostedVerification(bookingId,purpose,now()))return {status:'pending_review'};
  const square=squareFactory({env,purpose});
  const recovery=createHostedCheckoutRecovery({ledger,square,assertClosureEligible:()=>{throw Error('Owner closure required')},finalize:(bookingId,paymentReference)=>finalize({bookingId,paymentReference},now())});
  const result=await recovery.reconcile(bookingId);
  if(result.status==='paid')return {status:purpose==='balance'?'paid_in_full':result.disposition.confirmed?'confirmed':result.disposition.refundPending?'refund_pending':'refunded'};
  return {status:'pending_review'};
 }catch{return {status:'review_required'}}
}
export function createOwnedHostedPaymentHost({origin,sessions,dispatch}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof sessions?.authenticate!=='function'||typeof dispatch!=='function')throw Error('Verified rider required');
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 return async(req,env)=>{
  const u=new URL(req.url);if(!enabled(env)||env.EXCURSION_RIDER_ENABLED!=='true'||u.origin!==origin||u.pathname!=='/secure-rider/excursions/payment'||u.search)return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'forbidden'},403);
  let actor;try{actor=await sessions.authenticate(req)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!id(actor.id))return json({error:'unauthorized'},401);
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>1024){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
   b=JSON.parse(s);if(!b||Object.keys(b).length!==3||!id(b.bookingId)||!['reservation','balance'].includes(b.purpose)||!['open','verify'].includes(b.action))throw Error();
  }catch{return json({error:'invalid request'},400)}
  try{
   const result=await dispatch({id:actor.id,role:'rider'},b);if(result?.status==='unavailable')return json({error:'not found'},404);
   if(result?.status==='created'&&safeHostedCheckoutLink(result.url,'production'))return json({status:'created',url:result.url},200);
   if(['review_required','pending_review','confirmed','refund_pending','refunded','paid_in_full'].includes(result?.status))return json({status:result.status},200);
   return json({error:'unavailable'},503);
  }catch{return json({error:'unavailable'},503)}
 };
}
