import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {hostedReservationEnabled,runHostedReservation} from './staging-hosted-reservation.mjs';
import {hostedBalanceEnabled,runHostedBalance} from './staging-hosted-balance.mjs';
import {refundEnabled,REFUND_DEMO_ID,runOwnerRefund} from './staging-owner-refund.mjs';
export const DEMO_BOOKING_ID='brc-owner-sandbox-excursion-v1';
const rider=Object.freeze({role:'rider',id:'brc-owner-sandbox-rider-v1'});
const bookingActions=['status','request','approve','create','recover','reconcile','cancel','expire','close','simulate-trip','balance-create','balance-recover','balance-reconcile'];
const refundActions=['status','request','approve','create','recover','reconcile','cancel','expire','close','submit-refund','verify-refund'];
export const demoActions=Object.freeze([...bookingActions,...refundActions.map(a=>'refund-'+a)]);
export const ownerBookingDemoEnabled=env=>hostedReservationEnabled(env)&&env.EXCURSION_RIDER_ENABLED==='false'&&env.EXCURSION_OWNER_BOOKING_TEST_ENABLED==='true';
const validOwner=(env,actor)=>typeof env.EXCURSION_OWNER_EMAIL==='string'&&env.EXCURSION_OWNER_EMAIL.trim()!==''&&actor?.role==='owner'&&actor.id===env.EXCURSION_OWNER_EMAIL.toLowerCase();

export async function runOwnerBookingDemo({env,ctx,coordinator,actor,action,now=Date.now,square,balanceSquare,refundSquare}={}){
 if(!ownerBookingDemoEnabled(env)||!validOwner(env,actor)||!demoActions.includes(action)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString())throw Error('Unavailable');
 const refundMode=action.startsWith('refund-');
 if(refundMode){if(!refundEnabled(env))throw Error('Unavailable');action=action.slice(7)}
 const balanceEnabled=!refundMode&&hostedBalanceEnabled(env);
 const id=refundMode?REFUND_DEMO_ID:DEMO_BOOKING_ID,read=()=>coordinator.readOwnedContext(id,rider)?.booking??null;
 const snapshot=()=>{
  const booking=read();
  if(!booking)return {bookingStatus:'not_created',checkoutStatus:'none',paidCents:0,holdExpiresMs:null,refundStatus:'none',allowed:['request']};
  const ledger=coordinator.hostedCheckout.get(id);
  const expired=booking.status==='awaiting_payment'&&now()>=booking.holdExpiresMs;
  const bookingStatus=expired?'hold_expired':booking.status;
  const disposition=coordinator.sql.exec('SELECT disposition FROM reservation_payment_dispositions WHERE booking_id=?',id).toArray()[0]?.disposition;
  const refund=coordinator.sql.exec('SELECT state FROM refund_queue WHERE booking_id=?',id).toArray()[0]?.state;
  const allowed=[];
  if(bookingStatus==='requested')allowed.push('approve','cancel');
  if(bookingStatus==='awaiting_payment'){allowed.push('cancel');if(!ledger||ledger.state==='prepared'||(ledger.state==='created'&&!ledger.closeState))allowed.push('create')}
  if(bookingStatus==='hold_expired')allowed.push('expire');
  if(bookingStatus==='confirmed')allowed.push('cancel');
  if(ledger?.state==='submitted')allowed.push('recover');
  if(['created','verified'].includes(ledger?.state)&&!(refundMode&&refund==='completed'))allowed.push('reconcile');
  if(['hold_expired','expired','cancelled'].includes(bookingStatus)&&ledger?.state==='created'&&!ledger.closeState)allowed.push('close');
  let refundDetail='none';
  if(refundMode&&refund){
   const attempt=coordinator.sql.exec('SELECT name FROM sqlite_master WHERE type=? AND name=?','table','reservation_refunds').toArray()[0]&&coordinator.sql.exec('SELECT state FROM reservation_refunds WHERE booking_id=?',id).toArray()[0];
   refundDetail=refund==='completed'?'refunded':!attempt?'refund_due':attempt.state==='PENDING'?'pending':attempt.state==='COMPLETED'?'sync_required':'review_required';
   if(refundDetail==='refund_due')allowed.push('submit-refund');
   if(['pending','sync_required'].includes(refundDetail))allowed.push('verify-refund');
  }
  const balance=coordinator.hostedBalance.get(id);
  if(balanceEnabled){
   if(bookingStatus==='confirmed'&&ledger?.state==='verified')allowed.push('simulate-trip');
   if(bookingStatus==='active')allowed.push('simulate-trip');
   if(bookingStatus==='awaiting_balance'&&(!balance||['prepared','created'].includes(balance.state)))allowed.push('balance-create');
   if(balance?.state==='submitted')allowed.push('balance-recover');
   if(['created','verified'].includes(balance?.state))allowed.push('balance-reconcile');
  }
  return {bookingStatus,checkoutStatus:ledger?.state??'none',refundDetail,refundedCents:booking.refundedCents??0,balanceStatus:balance?.state??'none',balanceCents:booking.finalFare?.balanceCents??0,paidCents:booking.paidCents,holdExpiresMs:booking.status==='awaiting_payment'?booking.holdExpiresMs:null,refundStatus:refund==='completed'?'completed':(refund||disposition==='refund_pending')?'pending':'none',allowed};
 };
 if(action==='status')return {status:'ready',...snapshot()};
 if(action==='request'){
  if(read())return {status:'existing',...snapshot()};
  const at=now();
  const result=coordinator.executeForRider({id,commandId:id+'-request',action:'request',expectedRevision:0,input:{pickupMs:at+(refundMode?1440:180)*60000,durationMinutes:120,passengers:2,itinerary:{type:'destination',pickup:'Synthetic pickup',dropoff:'Synthetic destination',description:'Sandbox-only excursion test'}}},rider,at);
  return {status:result.ok?'requested':'review_required',...snapshot()};
 }
 if(!read()||!snapshot().allowed.includes(action))return {status:'review_required',...snapshot()};
 if(refundMode&&['submit-refund','verify-refund'].includes(action)){
  const result=await runOwnerRefund({env,ctx,coordinator,actor,action:action==='submit-refund'?'submit':'reconcile',square:refundSquare});
  return {...result,...snapshot()};
 }
 // Only this fixed synthetic booking can advance on a simulated trip clock.
 if(action==='simulate-trip'){
  let b=read();
  if(b.status==='confirmed'){
   const verified=await runHostedReservation({env,ctx,coordinator,actor,action:'reconcile',bookingId:id,now,square});
   if(verified.status!=='confirmed')return {status:'review_required',...snapshot()};
   b=read();
   const row=coordinator.sql.exec('SELECT revision FROM booking_state WHERE id=?',id).toArray()[0];
   const start=coordinator.execute({id,action:'start',commandId:id+'-start',expectedRevision:row.revision,input:{driverPresentMs:b.pickupMs}},b.pickupMs);
   if(!start.ok)return {status:'review_required',...snapshot()};
   b=read();
  }
  if(b.status!=='active')return {status:'review_required',...snapshot()};
  const row=coordinator.sql.exec('SELECT revision FROM booking_state WHERE id=?',id).toArray()[0];
  const finish=coordinator.execute({id,action:'finish',commandId:id+'-finish',expectedRevision:row.revision,input:{}},b.startMs+120*60000);
  return {status:finish.ok?finish.booking.status:'review_required',...snapshot()};
 }
 if(action.startsWith('balance-')){
  const result=await runHostedBalance({env,ctx,coordinator,actor,action:action.slice(8),bookingId:id,now:()=>Math.max(now(),read()?.endMs??0),square:balanceSquare});
  return {...result,...snapshot()};
 }
 if(['approve','cancel','expire'].includes(action)){
  const row=coordinator.sql.exec('SELECT revision FROM booking_state WHERE id=?',id).toArray()[0];
  const input=action==='approve'?{repositionMinutes:15,bufferMinutes:15}:action==='cancel'?{reason:'driver'}:{};
  const result=coordinator.execute({id,action,commandId:id+'-'+action,expectedRevision:row.revision,input},now());
  return {status:result.ok?result.booking.status:'review_required',...snapshot()};
 }
 const result=await runHostedReservation({env,ctx,coordinator,actor,action,bookingId:id,now,square});
 return {...result,...snapshot()};
}
