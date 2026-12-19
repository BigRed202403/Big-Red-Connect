import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {createSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {createHostedCheckoutWorkflow,createHostedCheckoutRecovery} from './hosted-checkout-intents.mjs';

// Private, separately gated Sandbox composition. No HTTP route or scheduler.
export const hostedBalanceEnabled=env=>env?.EXCURSION_ENVIRONMENT==='staging'&&env.EXCURSION_ADMIN_ENABLED==='true'&&env.EXCURSION_RIDER_ENABLED==='false'&&env.EXCURSION_SQUARE_BALANCE_ENABLED==='true';
const valid=(x,max=200)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
export async function runHostedBalance({env,ctx,coordinator,actor,bookingId,action,now=Date.now,square}={}){
 if(!hostedBalanceEnabled(env)||!valid(env.EXCURSION_OWNER_EMAIL,254)||actor?.role!=='owner'||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase()||!valid(bookingId)||!['create','recover','reconcile'].includes(action)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString())throw Error('Unavailable');
 const ledger=coordinator.hostedBalance;
 try{
  square??=createSquareHostedCheckout({accessToken:env.SQUARE_SANDBOX_ACCESS_TOKEN,locationId:env.SQUARE_SANDBOX_LOCATION_ID,apiVersion:env.SQUARE_SANDBOX_API_VERSION,purpose:'balance'});
  const eligible=id=>coordinator.beginHostedBalance({bookingId:id,actor},now());
  const workflow=createHostedCheckoutWorkflow({ledger,square,beginEligible:eligible});
  const recovery=createHostedCheckoutRecovery({ledger,square,assertClosureEligible:()=>{throw Error('Balance closure not enabled')},finalize:(id,ref)=>coordinator.finalizeHostedBalance({bookingId:id,paymentReference:ref},now())});
  const row=ledger.get(bookingId);
  if(action==='create'||action==='recover'){
   if(action==='create'&&(row?.state==='submitted'||row?.state==='verified'||row?.closeState))return {status:'review_required'};
   const checkout=await (action==='create'?workflow.create(bookingId):workflow.recover(bookingId));
   await eligible(bookingId);
   return {status:'created',url:checkout.url};
  }
  const result=await recovery.reconcile(bookingId);
  if(result.status==='paid'&&result.disposition?.ok===true&&result.disposition.booking?.status==='completed')return {status:'settled'};
  return {status:'review_required'};
 }catch{return {status:'review_required'}}
}
