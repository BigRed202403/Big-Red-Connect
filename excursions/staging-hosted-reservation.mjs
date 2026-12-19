import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {createSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {createHostedCheckoutWorkflow,createHostedCheckoutRecovery} from './hosted-checkout-intents.mjs';

// Private staging composition. Only the owning Worker can call this RPC;
// it must authenticate the owner before forwarding an action. No HTTP route.
export const hostedReservationEnabled=env=>env?.EXCURSION_ENVIRONMENT==='staging'&&env.EXCURSION_ADMIN_ENABLED==='true'&&env.EXCURSION_SQUARE_BOOKING_ENABLED==='true';
const valid=(x,max=200)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
const actions=['create','recover','reconcile','close'];
export async function runHostedReservation({env,ctx,coordinator,actor,bookingId,action,now=Date.now,square}={}){
 if(!hostedReservationEnabled(env)||!valid(env.EXCURSION_OWNER_EMAIL,254)||actor?.role!=='owner'||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase()||!valid(bookingId)||!actions.includes(action)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString())throw Error('Unavailable');
 const ledger=coordinator.hostedCheckout;
 square??=createSquareHostedCheckout({accessToken:env.SQUARE_SANDBOX_ACCESS_TOKEN,locationId:env.SQUARE_SANDBOX_LOCATION_ID,apiVersion:env.SQUARE_SANDBOX_API_VERSION});
 const eligible=id=>coordinator.beginHostedReservation({bookingId:id,actor},now());
 const workflow=createHostedCheckoutWorkflow({ledger,square,beginEligible:eligible});
 const recovery=createHostedCheckoutRecovery({ledger,square,assertClosureEligible:id=>coordinator.assertHostedClosureEligible(id,now()),finalize:(id,ref)=>coordinator.finalizeHostedReservation({bookingId:id,paymentReference:ref},now())});
 const project=result=>{
  if(result.status==='paid')return {status:result.disposition.confirmed?'confirmed':result.disposition.refundPending?'refund_pending':'refunded'};
  if(result.status==='cancelled_no_tender')return {status:'cancelled_no_tender'};
  return {status:'pending_review'};
 };
 const row=ledger.get(bookingId);
 try{
  if(action==='create'){
   if(row?.state==='submitted'||row?.state==='verified'||row?.closeState)return {status:'review_required'};
   const checkout=await workflow.create(bookingId);
   // Don't hand out a link if the booking ceased to be eligible during I/O.
   try{await eligible(bookingId)}catch{return {status:'review_required'}}
   return {status:'created',url:checkout.url};
  }
  if(action==='recover'){
   const checkout=await workflow.recover(bookingId);
   try{await eligible(bookingId)}catch{return {status:'review_required'}}
   return {status:'created',url:checkout.url};
  }
  if(action==='reconcile')return project(await recovery.reconcile(bookingId));
  return project(await recovery.close(bookingId));
 }catch{
  // Do not disclose provider details, receipt identity, booking data, or secrets.
  // A submitted intent is not automatically retried; reconciliation is explicit.
  return {status:'review_required'};
 }
}
