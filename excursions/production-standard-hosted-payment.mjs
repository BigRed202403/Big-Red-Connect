import {standardSettlementEnabled} from './production-standard-settlement.mjs';
import {createLiveSquareHostedCheckout,safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
import {createHostedCheckoutWorkflow,createHostedCheckoutRecovery} from './hosted-checkout-intents.mjs';
import {readDriverPayment} from './financial-reconciliation.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
export const standardHostedEnabled=e=>standardSettlementEnabled(e)&&e.EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED==='true'&&e.EXCURSION_LIVE_PAYMENTS_READY==='true'&&e.EXCURSION_LIVE_PAYMENT_ENABLED==='true';
const matchesOwner=(actor,env)=>actor?.role==='owner'&&typeof env.EXCURSION_OWNER_EMAIL==='string'&&actor.id===env.EXCURSION_OWNER_EMAIL.toLowerCase();
export async function runStandardHostedPayment({env,coordinator,actor,bookingId,action,now=Date.now,squareFactory=createLiveSquareHostedCheckout}={}){
 if(!standardHostedEnabled(env)||!id(bookingId)||!['open','verify','recover'].includes(action)||!coordinator.standardRiders.isManaged(bookingId)||!(matchesOwner(actor,env)||(actor?.role==='rider'&&id(actor.id)&&coordinator.readOwnedContext(bookingId,actor)))||(action==='recover'&&!matchesOwner(actor,env)))return {status:'unavailable'};
 try{
  const view=readDriverPayment(coordinator.sql,bookingId),ledger=coordinator.hostedBalance;
  if(view?.rideKind!=='standard'||view.rideStatus!=='completed'||view.paymentMethod!=='square')return {status:'unavailable'};
  const current=ledger.get(bookingId);
  if(view.status==='paid')return {status:'paid_in_full'};
  const eligible=()=>coordinator.beginStandardHostedBalance({bookingId,actor},now());
  if(action==='open'){
   if(!current&&(view.reviewRequired||view.status!=='balance_due'))return {status:'review_required'};
   if(current?.state==='submitted'||current?.state==='verified'||current?.closeState)return {status:'review_required'};
   await eligible();
   const square=squareFactory({env,purpose:'balance',rideKind:'standard'});
   const workflow=createHostedCheckoutWorkflow({ledger,square,beginEligible:eligible});
   const checkout=await workflow.create(bookingId);
   await eligible();
   if(!safeHostedCheckoutLink(checkout.url,'production'))return {status:'review_required'};
   return {status:'created',url:checkout.url};
  }
  if(!current||!coordinator.reserveHostedVerification(bookingId,'balance',now()))return {status:'pending_review'};
  if(action==='recover'){
   if(current.state!=='submitted')return {status:'review_required'};
   const square=squareFactory({env,purpose:'balance',rideKind:'standard'});
   const workflow=createHostedCheckoutWorkflow({ledger,square,beginEligible:()=>{throw Error('Recovery never creates checkout')}});
   const checkout=await workflow.recover(bookingId);
   // Return no link from recovery; owner must reopen after checking eligibility.
   return safeHostedCheckoutLink(checkout.url,'production')?{status:'recovered'}:{status:'review_required'};
  }
  if(!['created','verified'].includes(current.state))return {status:'review_required'};
  const square=squareFactory({env,purpose:'balance',rideKind:'standard'});
  const recovery=createHostedCheckoutRecovery({ledger,square,assertClosureEligible:()=>{throw Error('Closure unavailable')},finalize:(bookingId,paymentReference)=>coordinator.finalizeStandardHostedBalance({bookingId,paymentReference},now())});
  const result=await recovery.reconcile(bookingId);
  return {status:result.status==='paid'?'paid_in_full':'pending_review'};
 }catch{return {status:'review_required'}}
}
export function createStandardHostedPaymentHost({origin,role,authenticate,dispatch}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||!['owner','rider'].includes(role)||typeof authenticate!=='function'||typeof dispatch!=='function')throw Error('Trusted payment service required');
 const path=role==='owner'?'/secure-admin/driver/checkout':'/secure-rider/standard-payment/checkout';
 const json=(v,status)=>Response.json(v,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 return async(req,env)=>{
  const u=new URL(req.url);if(!standardHostedEnabled(env)||(role==='rider'&&env.EXCURSION_RIDER_ENABLED!=='true')||u.origin!==origin||u.pathname!==path||u.search)return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!==role||(role==='owner'?!matchesOwner(actor,env):!id(actor.id)))return json({error:'unauthorized'},401);
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>1024){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
   b=JSON.parse(s);if(!b||Object.keys(b).length!==2||!id(b.bookingId)||!['open','verify',...(role==='owner'?['recover']:[])].includes(b.action))throw Error();
  }catch{return json({error:'invalid request'},400)}
  try{
   const r=await dispatch({id:actor.id,role},b);if(r?.status==='unavailable')return json({error:'not found'},404);
   if(r?.status==='created'&&safeHostedCheckoutLink(r.url,'production'))return json({status:'created',url:r.url},200);
   if(['paid_in_full','pending_review','review_required','recovered'].includes(r?.status))return json({status:r.status},200);
   return json({error:'unavailable'},503);
  }catch{return json({error:'unavailable'},503)}
 };
}
