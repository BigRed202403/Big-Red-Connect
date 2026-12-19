import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {createSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {runHostedReservation} from './staging-hosted-reservation.mjs';
const minute=60000,initial=1000*minute,pickup=initial+120*minute;
const owner={role:'owner',id:'owner@example.test'},ctx={id:DRIVER_LOCK_KEY};
const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_SQUARE_BOOKING_ENABLED:'true',EXCURSION_OWNER_EMAIL:owner.id,RESERVATION_LOCK:{idFromName:n=>n}};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const coordinator=new BookingCoordinator({storage});let time=initial,creates=0,reads=0,order,link,receipt,lose=false;
 const fetcher=async(url,o)=>{
  assert.equal(new URL(url).origin,'https://connect.squareupsandbox.com');assert.equal(o.redirect,'error');
  const path=new URL(url).pathname;
  if(path==='/v2/online-checkout/payment-links'&&o.method==='POST'){
   creates++;const v=JSON.parse(o.body);assert.equal(v.order.location_id,'location');assert.equal(v.order.line_items[0].base_price_money.amount,6000);assert.equal(v.checkout_options.allow_tipping,false);assert.ok(v.idempotency_key);
   order={id:'order',location_id:'location',reference_id:v.order.reference_id,total_money:{amount:6000,currency:'USD'},state:'OPEN'};
   link={id:'link',order_id:'order',url:'https://sandbox.square.link/u/test'};
   if(lose)throw Error('response lost');return Response.json({payment_link:link});
  }
  if(path==='/v2/online-checkout/payment-links/link'&&o.method==='DELETE'){order={...order,state:'CANCELED'};return Response.json({id:'link',cancelled_order_id:'order'})}
  assert.equal(o.method,'GET');reads++;
  if(path==='/v2/orders/order')return Response.json({order});
  if(path==='/v2/payments/payment')return Response.json({payment:receipt});
  if(path==='/v2/online-checkout/payment-links')return Response.json({payment_links:[link]});
  throw Error('Unexpected request');
 };
 const square=createSquareHostedCheckout({accessToken:'test-token',locationId:'location',apiVersion:'2026-01-22',fetcher});
 const command=(id,action,expectedRevision,input={})=>coordinator.execute({id,action,expectedRevision,input,commandId:id+'-'+action},time);
 const request=(id='booking')=>coordinator.executeForRider({id,action:'request',expectedRevision:0,input:{pickupMs:pickup,durationMinutes:120,passengers:2,itinerary:{type:'destination',pickup:'Test A',dropoff:'Test B',description:'Synthetic tour'}},commandId:id+'-request'},{role:'rider',id:'synthetic-rider'},time);
 const approve=(id='booking')=>command(id,'approve',1,{repositionMinutes:15,bufferMinutes:15});
 const run=(action,patch={})=>runHostedReservation({env,ctx,coordinator,actor:owner,bookingId:'booking',action,now:()=>time,square,...patch});
 const pay=(patch={})=>{order={...order,state:'COMPLETED',tenders:[{payment_id:'payment',amount_money:{amount:6000,currency:'USD'}}]};receipt={id:'payment',order_id:'order',location_id:'location',status:'COMPLETED',amount_money:{amount:6000,currency:'USD'},total_money:{amount:6000,currency:'USD'},...patch}};
 const booking=()=>JSON.parse(db.prepare("SELECT record FROM booking_state WHERE id='booking'").get().record);
 return {db,coordinator,command,request,approve,run,pay,booking,setTime:v=>{time=v},loseResponse:()=>{lose=true},counts:()=>({creates,reads})};
}
test('real coordinator: approved hold, provider link, independent payment verification and atomic confirmation',async t=>{
 const f=fixture(t);assert.equal(f.request().ok,true);
 assert.deepEqual(await f.run('create'),{status:'review_required'});assert.equal(f.counts().creates,0);
 assert.equal(f.approve().ok,true);
 const created=await f.run('create');assert.deepEqual(created,{status:'created',url:'https://sandbox.square.link/u/test'});
 assert.deepEqual(await f.run('create'),created);assert.equal(f.counts().creates,1);
 assert.deepEqual(await f.run('reconcile'),{status:'pending_review'});assert.equal(f.booking().status,'awaiting_payment');
 f.pay({amount_money:{amount:5999,currency:'USD'}});assert.deepEqual(await f.run('reconcile'),{status:'review_required'});assert.equal(f.booking().status,'awaiting_payment');
 f.pay();assert.deepEqual(await f.run('reconcile'),{status:'confirmed'});assert.equal(f.booking().status,'confirmed');assert.equal(f.booking().paidCents,6000);assert.equal(f.booking().reservationChannel,'hosted_checkout');
 assert.equal(f.db.prepare("SELECT state FROM reservations WHERE id='booking'").get().state,'confirmed');
 assert.deepEqual(await f.run('reconcile'),{status:'confirmed'});assert.equal(f.db.prepare("SELECT count(*) AS n FROM reservation_payment_dispositions").get().n,1);
 assert.deepEqual(await f.run('create'),{status:'review_required'});assert.equal(f.counts().creates,1);
});
test('expired hold is not confirmed; verified late money is queued exactly once for refund',async t=>{
 const f=fixture(t);f.request();f.approve();await f.run('create');f.setTime(f.booking().holdExpiresMs+1);
 f.pay();assert.deepEqual(await f.run('reconcile'),{status:'refund_pending'});assert.deepEqual(await f.run('reconcile'),{status:'refund_pending'});
 assert.notEqual(f.booking().status,'confirmed');assert.equal(f.booking().paidCents,0);assert.equal(f.db.prepare('SELECT count(*) AS n FROM refund_queue').get().n,1);
 assert.equal(f.db.prepare('SELECT disposition FROM reservation_payment_dispositions').get().disposition,'refund_pending');
});
test('provider creation ambiguity recovers the existing link only; no second POST',async t=>{
 const f=fixture(t);f.request();f.approve();f.loseResponse();
 assert.deepEqual(await f.run('create'),{status:'review_required'});assert.deepEqual(await f.run('create'),{status:'review_required'});
 assert.deepEqual(await f.run('recover'),{status:'created',url:'https://sandbox.square.link/u/test'});assert.equal(f.counts().creates,1);
});
test('wrong owner, disabled, production, wrong coordinator and unrecognized actions fail before provider calls',async t=>{
 const f=fixture(t);f.request();f.approve();
 for(const patch of [{actor:{role:'rider',id:owner.id}},{actor:{role:'owner',id:'other@example.test'}},{env:{...env,EXCURSION_ENVIRONMENT:'production'}},{env:{...env,EXCURSION_SQUARE_BOOKING_ENABLED:'false'}},{ctx:{id:'smoke'}},{action:'refund'}])await assert.rejects(f.run('create',patch));
 assert.deepEqual(f.counts(),{creates:0,reads:0});assert.equal(f.booking().status,'awaiting_payment');
});
test('hold expires during provider response, link is not returned to owner',async t=>{
 const f=fixture(t);f.request();f.approve();const expiry=f.booking().holdExpiresMs;
 // Inject a trusted adapter that returns after the server clock advances.
 const square={async createReservationLink(){f.setTime(expiry+1);return {linkId:'link',orderId:'order',locationId:'location',url:'https://sandbox.square.link/u/test'}}};
 assert.deepEqual(await f.run('create',{square}),{status:'review_required'});
 assert.equal(f.coordinator.hostedCheckout.get('booking').state,'created');assert.notEqual(f.booking().status,'confirmed');
});

test('cancellation closes an unpaid link; an eligible hold cannot be closed',async t=>{
 const f=fixture(t);f.request();f.approve();await f.run('create');
 assert.deepEqual(await f.run('close'),{status:'review_required'});assert.equal(f.coordinator.hostedCheckout.get('booking').closeState,null);
 assert.equal(f.command('booking','cancel',2,{reason:'driver'}).ok,true);
 assert.deepEqual(await f.run('close'),{status:'cancelled_no_tender'});assert.equal(f.coordinator.hostedCheckout.get('booking').closeState,'closed');
 assert.deepEqual(await f.run('create'),{status:'review_required'});assert.equal(f.booking().status,'cancelled');assert.equal(f.counts().creates,1);
});
test('paid after booking cancellation is queued for refund, not confirmed',async t=>{
 const f=fixture(t);f.request();f.approve();await f.run('create');
 assert.equal(f.command('booking','cancel',2,{reason:'driver'}).ok,true);f.pay();
 assert.deepEqual(await f.run('close'),{status:'refund_pending'});assert.equal(f.booking().status,'cancelled');assert.equal(f.db.prepare('SELECT count(*) AS n FROM refund_queue').get().n,1);
});
