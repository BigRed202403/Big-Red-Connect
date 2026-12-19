import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {RefundService} from './refund-service.mjs';
import {createSquareSandbox} from './square-sandbox.mjs';
export const refundEnabled=env=>env?.EXCURSION_ENVIRONMENT==='staging'&&env.EXCURSION_ADMIN_ENABLED==='true'&&env.EXCURSION_RIDER_ENABLED==='false'&&env.EXCURSION_SQUARE_REFUND_ENABLED==='true';
export const REFUND_DEMO_ID='brc-owner-sandbox-refund-v1';
// No caller-supplied amount, payment ID, refund ID or booking ID. No scheduler.
export async function runOwnerRefund({env,ctx,coordinator,actor,action,square}={}){
 if(!refundEnabled(env)||typeof env.EXCURSION_OWNER_EMAIL!=='string'||!env.EXCURSION_OWNER_EMAIL.trim()||actor?.role!=='owner'||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase()||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString()||!['status','submit','reconcile'].includes(action))throw Error('Unavailable');
 const id=REFUND_DEMO_ID,sql=coordinator.sql;
 const queue=()=>sql.exec('SELECT * FROM refund_queue WHERE booking_id=?',id).toArray()[0];
 const snapshot=()=>{
  const q=queue();
  if(!q)return {status:'no_obligation',refundedCents:0};
  if(q.state==='completed')return {status:'refunded',refundedCents:6000};
  const row=sql.exec('SELECT state FROM reservation_refunds WHERE payment_id=?',q.payment_id).toArray()[0];
  return {status:row?.state==='COMPLETED'?'sync_required':row?.state==='PENDING'?'pending':row?'review_required':'refund_due',refundedCents:0};
 };
 // Create schema before reading, even if provider is unavailable.
 const service=new RefundService({storage:coordinator.storage,square:square??createSquareSandbox({accessToken:env.SQUARE_SANDBOX_ACCESS_TOKEN,locationId:env.SQUARE_SANDBOX_LOCATION_ID,apiVersion:env.SQUARE_SANDBOX_API_VERSION,fetcher:(url,opts)=>fetch(url,{...opts,redirect:'error'})}),loadObligation:bookingId=>bookingId===id?coordinator.refundObligation(id):null});
 if(action==='status')return snapshot();
 const q=queue();
 if(!q||q.state==='completed')return snapshot();
 const obligation=coordinator.refundObligation(id);
 if(!obligation||obligation.paymentId!==q.payment_id||obligation.amountCents!==6000)return {status:'review_required',refundedCents:0};
 try{
  let row=service.get(q.payment_id);
  if(action==='submit'&&!row)row=await service.submit(id);
  else if(action==='reconcile'&&row?.state==='PENDING'&&row.refund_ref)row=await service.reconcile(q.payment_id,row.refund_ref);
  // A submitted attempt without a provider ID is never retried blindly.
  if(row?.state==='COMPLETED'&&row.booking_id===id)coordinator.completeQueuedRefund(id,q.payment_id);
  return snapshot();
 }catch{return snapshot()}
}
