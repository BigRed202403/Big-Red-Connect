import {createSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {createHostedCheckoutWorkflow} from './hosted-checkout-intents.mjs';

export const SMOKE_NAME='__excursion_sandbox_hosted_smoke_v1__';
const FIXTURE=Object.freeze({bookingId:SMOKE_NAME,bookingReference:'BRC-SANDBOX-RESERVATION-01',idempotencyKey:'brc-sandbox-hosted-smoke-v1',purpose:'reservation',amountCents:6000,authorized:true});
export const smokeEnabled=env=>env?.EXCURSION_ENVIRONMENT==='staging'&&env.EXCURSION_RIDER_ENABLED==='false'&&env.EXCURSION_ADMIN_ENABLED==='true'&&env.EXCURSION_SQUARE_HOSTED_SMOKE_ENABLED==='true';
const id=FIXTURE.bookingId;

// Fixed isolated fixture only. No caller-selected booking, price, payment ID,
// card, customer, or provider URL. Never calls the real booking lifecycle.
export async function runHostedSmoke({env,ctx,ledger,action,square}){
 if(!smokeEnabled(env)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(SMOKE_NAME).toString()||!['create','inspect','recover'].includes(action))throw Error('Unavailable');
 square??=createSquareHostedCheckout({accessToken:env.SQUARE_SANDBOX_ACCESS_TOKEN,locationId:env.SQUARE_SANDBOX_LOCATION_ID,apiVersion:env.SQUARE_SANDBOX_API_VERSION});
 const workflow=createHostedCheckoutWorkflow({ledger,square,beginEligible:async bookingId=>bookingId===id?FIXTURE:null});
 const row=ledger.get(id);
 if(row?.state==='verified')return {status:'verified'};
 if(action==='create'){
  if(row?.state==='submitted')return {status:'review_required'};
  try{return {status:'created',url:(await workflow.create(id)).url}}
  catch{return {status:ledger.get(id)?.state==='submitted'?'review_required':'unavailable'}}
 }
 if(action==='recover'){
  if(row?.state!=='submitted')return {status:'not_pending'};
  try{return {status:'created',url:(await workflow.recover(id)).url}}
  catch{return {status:'review_required'}}
 }
 if(row?.state!=='created')return {status:row?.state==='submitted'?'review_required':'not_created'};
 try{
  const result=await square.inspectReservation(row.intent,row.checkout);
  if(result.status==='paid'){ledger.markVerified(id,result.payment);return {status:'verified'}}
  if(result.status==='unpaid_or_pending')return {status:'pending'};
  if(result.status==='cancelled_no_tender')return {status:'cancelled'};
 }catch{}
 return {status:'review_required'};
}
