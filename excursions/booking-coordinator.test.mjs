import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {runOwnedHostedPayment} from './production-hosted-payment.mjs';
import {runLiveRefundQueue} from './production-refunds.mjs';
import {runLiveCheckoutMaintenance} from './production-checkout-maintenance.mjs';
const m=60000,pickup=1000*m,now=pickup-120*m;
const request={pickupMs:pickup,durationMinutes:120,passengers:4,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}};
const approval={repositionMinutes:15,bufferMinutes:15};
const payment={reference:'test-payment',amountCents:6000,verified:true,method:'square',cardAuthorization:true};
function fixture(t,env={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]};}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const lock=new BookingCoordinator({storage},env);
 const cmd=(id,action,expectedRevision,input={},at=now,commandId=id+'-'+action)=>lock.execute({id,action,expectedRevision,input,commandId},at);
 return {db,cmd,storage,lock};
}
test('coordinator persists booking and slot together; rejects overlapping approval',t=>{
 const {db,cmd}=fixture(t);
 for(const id of ['a','b'])assert.equal(cmd(id,'request',0,request).ok,true);
 assert.equal(cmd('a','approve',1,approval).ok,true);
 assert.equal(cmd('b','approve',1,approval).ok,false);
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,1);
 assert.equal(JSON.parse(db.prepare("SELECT record FROM booking_state WHERE id='b'").get().record).status,'requested');
});
test('coordinator retries are idempotent and stale changes rejected',t=>{
 const {cmd}=fixture(t);
 const first=cmd('a','request',0,request);
 assert.deepEqual(cmd('a','request',0,request),first);
 assert.equal(cmd('a','request',0,{...request,passengers:3}).ok,false);
 assert.equal(cmd('a','approve',0,approval).ok,false);
 assert.equal(cmd('a','approve',1,approval).ok,true);
});
test('coordinator rolls back lock when booking write fails',t=>{
 const {db,cmd}=fixture(t);
 assert.equal(cmd('a','request',0,request).ok,true);
 db.exec("CREATE TRIGGER fail_write BEFORE UPDATE ON booking_state BEGIN SELECT RAISE(ABORT,'injected failure'); END");
 assert.throws(()=>cmd('a','approve',1,approval));
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,0);
 assert.equal(db.prepare("SELECT revision FROM booking_state WHERE id='a'").get().revision,1);
 db.exec('DROP TRIGGER fail_write');
 assert.equal(cmd('a','approve',1,approval).ok,true);
});
test('coordinator protects verified payment and tracks projection revision',t=>{
 const {db,cmd}=fixture(t);
 cmd('a','request',0,{...request,highDemand:true});cmd('a','approve',1,approval);
 assert.equal(cmd('a','confirm',2,{payment:{...payment,verified:false}},now+m).ok,false);
 assert.equal(cmd('a','confirm',2,{payment},now+m).ok,true);
 assert.equal(cmd('a','start',3,{driverPresentMs:pickup},pickup).ok,true);
 assert.equal(cmd('a','finish',4,{},pickup+60*m).booking.finalFare.totalCents,12000);
 assert.equal(cmd('a','settle',5,{amountCents:6000,verified:true,reference:'balance'}).ok,true);
 const p=db.prepare("SELECT revision,record FROM booking_projection WHERE id='a'").get();
 assert.equal(p.revision,6);assert.equal(JSON.parse(p.record).status,'completed');
});
test('coordinator disallows reusing payment reference across bookings',t=>{
 const {cmd}=fixture(t);
 cmd('a','request',0,request);cmd('a','approve',1,approval);cmd('a','confirm',2,{payment},now+m);
 cmd('b','request',0,{...request,pickupMs:pickup+180*m});cmd('b','approve',1,approval);
 assert.equal(cmd('b','confirm',2,{payment},now+m).ok,false);
});

test('standard two-hour booking finished at one hour charges normal minimum',t=>{
 const {cmd}=fixture(t);
 assert.equal(cmd('a','request',0,request).ok,true);
 assert.equal(cmd('a','approve',1,approval).ok,true);
 assert.equal(cmd('a','confirm',2,{payment},now+m).ok,true);
 assert.equal(cmd('a','start',3,{driverPresentMs:pickup},pickup).ok,true);
 const result=cmd('a','finish',4,{},pickup+60*m);
 assert.equal(result.booking.finalFare.totalCents,6000);
 assert.equal(result.booking.status,'completed');
});

test('standard rides and excursions reject conflicting protected windows in either order',t=>{
 const {cmd}=fixture(t);
 const window={startMs:pickup-15*m,endMs:pickup+135*m,bufferMs:15*m};
 assert.equal(cmd('standard','standard_reserve',0,window).ok,true);
 assert.equal(cmd('excursion','request',0,request).ok,true);
 assert.equal(cmd('excursion','approve',1,approval).ok,false);
 assert.equal(cmd('standard','standard_cancel',1).ok,true);
 assert.equal(cmd('excursion','approve',1,approval).ok,true);
 assert.equal(cmd('standard2','standard_reserve',0,window).ok,false);
});
test('active standard ride prevents overlapping excursion and releases after buffer',t=>{
 const {cmd}=fixture(t);
 assert.equal(cmd('standard','standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:5*m}).ok,true);
 assert.equal(cmd('standard','standard_start',1,{},pickup).ok,true);
 assert.equal(cmd('standard','standard_cancel',2,{},pickup).ok,false);
 assert.equal(cmd('standard','standard_finish',2,{},pickup+25*m).ok,true);
 assert.equal(cmd('next','standard_reserve',0,{startMs:pickup+26*m,endMs:pickup+40*m,bufferMs:0},pickup+25*m).ok,false);
 assert.equal(cmd('next','standard_reserve',0,{startMs:pickup+30*m,endMs:pickup+40*m,bufferMs:0},pickup+30*m).ok,true);
});

test('coordinator arms durable retry before commit and recovers projection after reconstruction',async t=>{
 const {db,storage}=fixture(t);
 let alarm=null,offline=true;
 storage.getAlarm=async()=>alarm;
 storage.setAlarm=async value=>{alarm=value};
 const writes=new Map();
 const env={BOOKING_PROJECTION_KV:{put:async(k,v)=>{if(offline)throw Error('offline');writes.set(k,v)}}};
 const coordinator=new BookingCoordinator({storage},env);
 const response=await coordinator.fetch(new Request('https://internal.invalid/',{method:'POST',body:JSON.stringify({id:'recovery',commandId:'recovery-1',expectedRevision:0,action:'request',input:{...request,pickupMs:Date.now()+3600000}})}));
 assert.equal(response.status,200);
 assert.ok(alarm>Date.now());
 assert.equal(db.prepare('SELECT count(*) AS n FROM booking_projection').get().n,1);
 offline=false;
 const restarted=new BookingCoordinator({storage},env);
 await restarted.alarm();
 assert.equal(db.prepare('SELECT count(*) AS n FROM booking_projection').get().n,0);
 assert.equal(writes.size,1);
});
test('coordinator fails closed if recovery alarm cannot be armed',async t=>{
 const {db,storage}=fixture(t);
 storage.getAlarm=async()=>null;storage.setAlarm=async()=>{throw Error('unavailable')};
 const coordinator=new BookingCoordinator({storage},{BOOKING_PROJECTION_KV:{put:async()=>{}}});
 const response=await coordinator.fetch(new Request('https://internal.invalid/',{method:'POST',body:JSON.stringify({id:'blocked',commandId:'blocked-1',expectedRevision:0,action:'request',input:request})}));
 assert.equal(response.status,503);
 assert.equal(db.prepare('SELECT count(*) AS n FROM booking_state').get().n,0);
});

test('approved extension updates duration and dispatch window atomically',t=>{
 const {db,cmd}=fixture(t);
 cmd('a','request',0,request);cmd('a','approve',1,approval);cmd('a','confirm',2,{payment},now+m);cmd('a','start',3,{driverPresentMs:pickup},pickup);
 const result=cmd('a','extend',4,{additionalMinutes:15,driverApproved:true},pickup+30*m);
 assert.equal(result.ok,true);assert.equal(result.booking.durationMinutes,135);
 assert.equal(db.prepare("SELECT end_ms FROM reservations WHERE id='a'").get().end_ms,pickup+150*m);
 assert.equal(result.booking.minimum,60);
});
test('extension requires driver approval and rejects conflict without changing revision',t=>{
 const {db,cmd}=fixture(t);
 cmd('a','request',0,request);cmd('a','approve',1,approval);cmd('a','confirm',2,{payment},now+m);cmd('a','start',3,{driverPresentMs:pickup},pickup);
 assert.equal(cmd('b','standard_reserve',0,{startMs:pickup+135*m,endMs:pickup+180*m,bufferMs:0},pickup+10*m).ok,true);
 assert.equal(cmd('a','extend',4,{additionalMinutes:15,driverApproved:false},pickup+30*m).ok,false);
 assert.equal(cmd('a','extend',4,{additionalMinutes:15,driverApproved:true},pickup+30*m).ok,false);
 assert.equal(db.prepare("SELECT revision FROM booking_state WHERE id='a'").get().revision,4);
 assert.equal(db.prepare("SELECT end_ms FROM reservations WHERE id='a'").get().end_ms,pickup+135*m);
});

function verifiedReservation(storage,id='a'){
 const coordinator=new BookingCoordinator({storage});
 const attemptId='attempt-'+id,reference='payment-'+id,cardId='card-'+id,consentId='consent-'+id;
 const a=coordinator.paymentAttempts,l=coordinator.paymentIntents;
 a.begin({bookingId:id,riderId:'r',attemptId});
 const advance=(from,to,value)=>a.advance({bookingId:id,attemptId,from,to,value});
 advance('started','card_verified',cardId);advance('card_verified','consent_recorded',consentId);
 l.prepare({bookingId:id,purpose:'reservation',cardId,customerId:'customer',amountCents:6000,bookingReference:id,consentId,authorized:true,idempotencyKey:'key-'+id});
 l.markSubmitted(id,'reservation');l.markVerified(id,'reservation',{reference,amountCents:6000,verified:true,method:'square'});
 advance('consent_recorded','payment_verified',reference);
 return {coordinator,input:{bookingId:id,attemptId,paymentReference:reference}};
}
test('verified payment finalization atomically confirms reservation and is idempotent',t=>{
 const {storage,db,cmd}=fixture(t);cmd('a','request',0,request);cmd('a','approve',1,approval);
 const {coordinator,input}=verifiedReservation(storage);
 const expected={confirmed:true,refundPending:false};
 assert.deepEqual(coordinator.finalizeReservationPayment(input,now+m),expected);
 assert.deepEqual(new BookingCoordinator({storage}).finalizeReservationPayment(input,now+2*m),expected);
 assert.equal(JSON.parse(db.prepare("SELECT record FROM booking_state WHERE id='a'").get().record).status,'confirmed');
 assert.equal(db.prepare("SELECT state FROM reservations WHERE id='a'").get().state,'confirmed');
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservation_payment_dispositions').get().n,1);
});
test('expired or cancelled reservation retains full refund obligation after verified charge',t=>{
 const {storage,db,cmd}=fixture(t);
 for(const [id,pickupMs,cancelled] of [['a',pickup,false],['b',pickup+180*m,true]]){
  cmd(id,'request',0,{...request,pickupMs});cmd(id,'approve',1,approval);
  if(cancelled)assert.equal(cmd(id,'cancel',2,{reason:'driver'},now+m).ok,true);
  const {coordinator,input}=verifiedReservation(storage,id);
  assert.deepEqual(coordinator.finalizeReservationPayment(input,now+61*m),{confirmed:false,refundPending:true});
  assert.deepEqual(new BookingCoordinator({storage}).finalizeReservationPayment(input,now+62*m),{confirmed:false,refundPending:true});
  const row=db.prepare('SELECT * FROM reservation_payment_dispositions WHERE booking_id=?').get(id);
  assert.equal(row.amount_cents,6000);assert.equal(row.disposition,'refund_pending');
 }
});
test('finalization rejects unverifiable payment references',t=>{
 const {storage,cmd,db}=fixture(t);cmd('a','request',0,request);cmd('a','approve',1,approval);
 const {coordinator,input}=verifiedReservation(storage);
 assert.throws(()=>coordinator.finalizeReservationPayment({...input,paymentReference:'invented'},now+m));
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservation_payment_dispositions').get().n,0);
});
test('payment disposition write failure rolls back booking and dispatch confirmation',t=>{
 const {storage,cmd,db}=fixture(t);cmd('a','request',0,request);cmd('a','approve',1,approval);
 const {coordinator,input}=verifiedReservation(storage);
 db.exec("CREATE TRIGGER fail_disposition BEFORE INSERT ON reservation_payment_dispositions BEGIN SELECT RAISE(ABORT,'injected failure'); END");
 assert.throws(()=>coordinator.finalizeReservationPayment(input,now+m));
 assert.equal(JSON.parse(db.prepare("SELECT record FROM booking_state WHERE id='a'").get().record).status,'awaiting_payment');
 assert.equal(db.prepare("SELECT state FROM reservations WHERE id='a'").get().state,'hold');
 assert.equal(db.prepare('SELECT count(*) AS n FROM payment_references').get().n,0);
 db.exec('DROP TRIGGER fail_disposition');
 assert.equal(coordinator.finalizeReservationPayment(input,now+m).confirmed,true);
});

test('refund obligation is derived from failed confirmation, never caller amount',t=>{
 const {storage,cmd}=fixture(t);cmd('a','request',0,request);cmd('a','approve',1,approval);
 const {coordinator,input}=verifiedReservation(storage);
 assert.equal(coordinator.refundObligation('a'),null);
 coordinator.finalizeReservationPayment(input,now+61*m);
 assert.deepEqual(coordinator.refundObligation('a'),{bookingId:'a',paymentId:'payment-a',amountCents:6000,authorized:true});
});
test('confirmed payment is refundable only under eligible cancellation policy',t=>{
 const {storage,cmd}=fixture(t);
 for(const [id,offset,reason,early,eligible] of [['a',0,'driver',false,true],['b',180,'rider',false,false],['c',1800,'rider',true,true]]){
  const pickupMs=pickup+offset*m;
  cmd(id,'request',0,{...request,pickupMs});cmd(id,'approve',1,approval);
  const {coordinator,input}=verifiedReservation(storage,id);
  assert.equal(coordinator.finalizeReservationPayment(input,now+m).confirmed,true);
  assert.equal(coordinator.refundObligation(id),null);
  assert.equal(cmd(id,'cancel',3,{reason},early?pickupMs-24*60*m:pickupMs-10*m).ok,true);
  assert.equal(!!coordinator.refundObligation(id),eligible);
 }
});
test('unverified and alternate payment references cannot authorize Square refunds',t=>{
 const {storage,cmd}=fixture(t);cmd('a','request',0,request);cmd('a','approve',1,approval);
 const coordinator=new BookingCoordinator({storage});
 assert.equal(coordinator.refundObligation('missing'),null);
 assert.equal(coordinator.refundObligation('a'),null);
 cmd('a','confirm',2,{payment:{...payment,method:'venmo',establishedCustomer:true,goodPaymentStanding:true,alternateApproved:true}},now+m);
 cmd('a','cancel',3,{reason:'driver'},now+2*m);
 assert.equal(coordinator.refundObligation('a'),null);
});

import {RefundService} from './refund-service.mjs';
import {drainRefundQueue} from './refund-queue.mjs';
function queuedRefund(t,{failedConfirmation=false}={}){
 const {storage,db,cmd}=fixture(t);
 cmd('a','request',0,request);cmd('a','approve',1,approval);
 const {coordinator,input}=verifiedReservation(storage);
 coordinator.finalizeReservationPayment(input,failedConfirmation?now+61*m:now+m);
 if(!failedConfirmation)assert.equal(cmd('a','cancel',3,{reason:'driver'},now+2*m).ok,true);
 let calls=0;
 const completed={reference:'refund-a',paymentId:'payment-a',amountCents:6000,status:'COMPLETED',verified:true};
 const square={refundReservation:async()=>{calls++;return completed},readRefund:async()=>completed};
 const service=new RefundService({storage,square,loadObligation:id=>coordinator.refundObligation(id)});
 const drain=()=>drainRefundQueue({coordinator,service});
 return {storage,db,coordinator,service,square,completed,drain,calls:()=>calls};
}
test('eligible cancellation queues exactly one refund and synchronizes verified completion',async t=>{
 const f=queuedRefund(t);
 assert.equal(f.db.prepare('SELECT state FROM refund_queue').get().state,'pending');
 assert.deepEqual(await f.drain(),{completed:1,pending:0,review:0});
 const row=f.db.prepare("SELECT revision,record FROM booking_state WHERE id='a'").get();
 const b=JSON.parse(row.record);
 assert.equal(b.status,'cancelled');assert.equal(b.refundStatus,'completed');assert.equal(b.refundedCents,6000);assert.equal(b.refundDueCents,0);
 assert.equal(f.db.prepare("SELECT revision FROM booking_projection WHERE id='a'").get().revision,row.revision);
 assert.deepEqual(await f.drain(),{completed:0,pending:0,review:0});assert.equal(f.calls(),1);
});
test('failed confirmation refund prevents renewed booking confirmation',async t=>{
 const f=queuedRefund(t,{failedConfirmation:true});
 assert.equal((await f.drain()).completed,1);
 const b=JSON.parse(f.db.prepare("SELECT record FROM booking_state WHERE id='a'").get().record);
 assert.equal(b.status,'cancelled');assert.equal(b.refundedCents,6000);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM reservations WHERE id='a'").get().n,0);
});
test('refund synchronization failure recovers without a second provider refund',async t=>{
 const f=queuedRefund(t);
 f.db.exec("CREATE TRIGGER fail_refund_sync BEFORE UPDATE ON booking_state BEGIN SELECT RAISE(ABORT,'injected failure'); END");
 assert.deepEqual(await f.drain(),{completed:0,pending:1,review:0});
 assert.equal(f.service.get('payment-a').state,'COMPLETED');
 assert.equal(f.db.prepare('SELECT state FROM refund_queue').get().state,'pending');
 f.db.exec('DROP TRIGGER fail_refund_sync');
 const restarted=new BookingCoordinator({storage:f.storage});
 const service=new RefundService({storage:f.storage,square:f.square,loadObligation:id=>restarted.refundObligation(id)});
 assert.equal((await drainRefundQueue({coordinator:restarted,service})).completed,1);assert.equal(f.calls(),1);
});
test('pending refund is polled and uncertain submission is sent to review',async t=>{
 const f=queuedRefund(t);
 f.square.refundReservation=async()=>({...f.completed,status:'PENDING',verified:false});
 assert.equal((await f.drain()).pending,1);
 assert.equal((await f.drain()).completed,1);
 const g=queuedRefund(t);g.square.refundReservation=async()=>{throw Error('network interrupted')};
 assert.equal((await g.drain()).review,1);
 assert.equal(g.db.prepare('SELECT state FROM refund_queue').get().state,'review');
 assert.equal(g.service.get('payment-a').state,'submitted');
});
test('completed refund synchronization requires durable provider verification',t=>{
 const f=queuedRefund(t);
 assert.throws(()=>f.coordinator.completeQueuedRefund('a','payment-a'));
 assert.equal(f.db.prepare('SELECT state FROM refund_queue').get().state,'pending');
});

test('standard rides require no deposit and preserve fare without surcharge on completion',t=>{
 const {cmd}=fixture(t);
 const window={startMs:pickup,endMs:pickup+30*m,bufferMs:5*m};
 for(const method of ['square','cash','cash_app','venmo']){
  const id='standard-'+method;
  const result=cmd(id,'standard_reserve',0,{...window,fareCents:1000,paymentMethod:method},now);
  assert.equal(result.ok,true);assert.equal(result.booking.paidCents,0);assert.equal(result.booking.paymentStatus,'not_due');
  assert.equal(cmd(id,'standard_start',1,{},window.startMs).ok,true);
  const finished=cmd(id,'standard_finish',2,{},window.startMs+25*m);
  assert.equal(finished.booking.status,'completed');assert.equal(finished.booking.paymentStatus,'awaiting_payment');
  assert.deepEqual(finished.booking.finalFare,{fareCents:1000,surchargeCents:0,totalCents:1000});
  // Advance the window for the next independent ride.
  window.startMs+=60*m;window.endMs+=60*m;
 }
});
test('standard ride payment obligation is separate from released dispatch slot',t=>{
 const {cmd}=fixture(t);
 assert.equal(cmd('a','standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:0,fareCents:1500,paymentMethod:'cash'}).ok,true);
 assert.equal(cmd('a','standard_start',1,{},pickup).ok,true);
 assert.equal(cmd('a','standard_finish',2,{},pickup+20*m).booking.paymentStatus,'awaiting_payment');
 assert.equal(cmd('b','standard_reserve',0,{startMs:pickup+20*m,endMs:pickup+50*m,bufferMs:0},pickup+20*m).ok,true);
});
test('cancelled standard ride has no automatic charge obligation',t=>{
 const {cmd}=fixture(t);
 const window={startMs:pickup,endMs:pickup+30*m,bufferMs:0};
 assert.equal(cmd('a','standard_reserve',0,{...window,fareCents:1000,paymentMethod:'square'}).ok,true);
 assert.equal(cmd('a','standard_cancel',1).booking.paymentStatus,'not_due');
 assert.equal(cmd('b','standard_reserve',0,{...window,fareCents:-1,paymentMethod:'square'}).ok,false);
 assert.equal(cmd('c','standard_reserve',0,{...window,fareCents:1000,paymentMethod:'unknown'}).ok,false);
});

function completedStandard(f,id,method='square',amount=1500,start=pickup){
 assert.equal(f.cmd(id,'standard_reserve',0,{startMs:start,endMs:start+30*m,bufferMs:0,fareCents:amount,paymentMethod:method},now).ok,true);
 assert.equal(f.cmd(id,'standard_start',1,{},start).ok,true);
 assert.equal(f.cmd(id,'standard_finish',2,{},start+20*m).ok,true);
}
function standardIntent(coordinator,id,amount=1500){
 const l=coordinator.paymentIntents;
 l.prepare({bookingId:id,purpose:'balance',cardId:'card-'+id,customerId:'customer',amountCents:amount,bookingReference:id,consentId:'consent-'+id,authorized:true,idempotencyKey:'key-'+id});
 return l;
}
test('standard Square settlement consumes verified ledger exactly once',t=>{
 const f=fixture(t);completedStandard(f,'a');
 const c=new BookingCoordinator({storage:f.storage}),l=standardIntent(c,'a');
 const input={bookingId:'a',paymentReference:'square-1'};
 assert.throws(()=>c.finalizeStandardSquare(input,pickup+21*m));
 l.markSubmitted('a','balance');
 assert.throws(()=>c.finalizeStandardSquare(input,pickup+21*m));
 l.markVerified('a','balance',{reference:'square-1',amountCents:1500,verified:true,method:'square'});
 assert.throws(()=>c.finalizeStandardSquare({...input,paymentReference:'fake'},pickup+21*m));
 const result=c.finalizeStandardSquare(input,pickup+21*m);
 assert.equal(result.booking.paymentStatus,'paid');assert.equal(result.booking.status,'completed');assert.equal(result.booking.paidCents,1500);assert.equal(result.revision,4);
 const reopened=new BookingCoordinator({storage:f.storage});
 assert.deepEqual(reopened.finalizeStandardSquare(input,pickup+22*m),result);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM standard_payment_settlements').get().n,1);
 assert.equal(JSON.parse(f.db.prepare("SELECT record FROM booking_projection WHERE id='a'").get().record).paymentStatus,'paid');
});
test('standard Square settlement blocks wrong amount and wrong tender',t=>{
 const f=fixture(t);completedStandard(f,'a','square');
 const c=new BookingCoordinator({storage:f.storage}),l=standardIntent(c,'a',1400);
 l.markSubmitted('a','balance');l.markVerified('a','balance',{reference:'square-1',amountCents:1400,verified:true,method:'square'});
 assert.throws(()=>c.finalizeStandardSquare({bookingId:'a',paymentReference:'square-1'},pickup+21*m));
 assert.throws(()=>c.recordStandardTender({bookingId:'a',reference:'cash-1',amountCents:1500,method:'cash',confirmedBy:'driver'},pickup+21*m));
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM standard_payment_settlements').get().n,0);
});
test('standard alternate tenders require authenticated actual receipt confirmation',t=>{
 const f=fixture(t),c=new BookingCoordinator({storage:f.storage});
 for(const [i,method] of ['cash','cash_app','venmo'].entries()){
  const id='ride-'+i,start=pickup+i*60*m;completedStandard(f,id,method,1500,start);
  const input={bookingId:id,reference:'receipt-'+i,method,amountCents:1500,confirmedBy:'operator'};
  for(const patch of [{confirmedBy:''},{method:'square'},{amountCents:1499},{reference:''}])assert.throws(()=>c.recordStandardTender({...input,...patch},start+21*m));
  assert.equal(f.cmd(id,'standard_settle',3,{...input,verified:true},start+21*m).ok,false);
  const result=c.recordStandardTender(input,start+21*m);
  assert.equal(result.booking.paymentStatus,'paid');assert.equal(result.booking.paidCents,1500);
  assert.deepEqual(c.recordStandardTender(input,start+22*m),result);
  assert.throws(()=>c.recordStandardTender({...input,reference:'other-'+i},start+22*m));
  assert.equal(f.db.prepare('SELECT confirmed_by FROM standard_payment_settlements WHERE booking_id=?').get(id).confirmed_by,'operator');
 }
});
test('standard settlement rejects unfinished rides, shared receipt and pending Square intent',t=>{
 const f=fixture(t),c=new BookingCoordinator({storage:f.storage});
 completedStandard(f,'a','cash');completedStandard(f,'b','cash',1500,pickup+60*m);
 const input={bookingId:'a',reference:'receipt',method:'cash',amountCents:1500,confirmedBy:'operator'};
 c.recordStandardTender(input,pickup+21*m);
 assert.throws(()=>c.recordStandardTender({...input,bookingId:'b'},pickup+81*m));
 standardIntent(c,'b');
 assert.throws(()=>c.recordStandardTender({...input,bookingId:'b',reference:'new-receipt'},pickup+81*m));
 assert.equal(f.cmd('c','standard_reserve',0,{startMs:pickup+120*m,endMs:pickup+150*m,bufferMs:0,fareCents:1500,paymentMethod:'cash'}).ok,true);
 assert.throws(()=>c.recordStandardTender({...input,bookingId:'c',reference:'new-receipt'},pickup+121*m));
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM standard_payment_settlements').get().n,1);
});
test('standard payment write failure rolls back receipt, booking and projection',t=>{
 const f=fixture(t),c=new BookingCoordinator({storage:f.storage});completedStandard(f,'a','cash');
 const input={bookingId:'a',reference:'receipt',method:'cash',amountCents:1500,confirmedBy:'operator'};
 f.db.exec("CREATE TRIGGER fail_standard BEFORE UPDATE ON booking_state BEGIN SELECT RAISE(ABORT,'injected failure'); END");
 assert.throws(()=>c.recordStandardTender(input,pickup+21*m));
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM standard_payment_settlements').get().n,0);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM payment_references').get().n,0);
 assert.equal(JSON.parse(f.db.prepare("SELECT record FROM booking_state WHERE id='a'").get().record).paymentStatus,'awaiting_payment');
 f.db.exec('DROP TRIGGER fail_standard');
 assert.equal(c.recordStandardTender(input,pickup+21*m).booking.paymentStatus,'paid');
});

test('verified rider creation binds immutable ownership atomically and rejects cross-account replay',t=>{
 const {storage,db}=fixture(t),c=new BookingCoordinator({storage});
 const command={id:'owned',commandId:'owned-create',action:'request',expectedRevision:0,input:{...request,riderId:'victim'}};
 const owner={id:'real-rider',role:'rider'},other={id:'victim',role:'rider'};
 assert.equal(c.executeForRider(command,owner,now).ok,true);
 assert.equal(c.readOwnedContext('owned',owner).riderId,owner.id);
 assert.equal(c.readOwnedContext('owned',other),null);
 assert.equal(c.executeForRider(command,other,now).ok,false);
 assert.equal(c.executeForRider(command,owner,now).ok,true);
 assert.equal(c.executeForRider({...command,action:'approve',expectedRevision:1},owner,now).ok,false);
 assert.equal(c.executeForRider({...command,id:'other',commandId:'other-create'},{id:'x',role:'admin'},now).ok,false);
 assert.equal(db.prepare('SELECT count(*) AS n FROM booking_rider_owners').get().n,1);
 assert.equal(c.execute({id:'owned',commandId:'approve-owned',action:'approve',expectedRevision:1,input:approval},now).ok,true);
 assert.equal(c.readOwnedContext('owned',owner).booking.status,'awaiting_payment');
});
test('legacy bookings cannot be claimed by rider identifier or matching command replay',t=>{
 const {storage,cmd}=fixture(t),c=new BookingCoordinator({storage});
 assert.equal(cmd('legacy','request',0,request).ok,true);
 const actor={id:'rider',role:'rider'};
 assert.equal(c.readOwnedContext('legacy',actor),null);
 assert.equal(c.executeForRider({id:'legacy',commandId:'legacy-request',action:'request',expectedRevision:0,input:request},actor,now).ok,false);
});
test('ownership write failure rolls back booking and command',t=>{
 const {storage,db}=fixture(t),c=new BookingCoordinator({storage});
 db.exec("CREATE TRIGGER fail_owner BEFORE INSERT ON booking_rider_owners BEGIN SELECT RAISE(ABORT,'injected failure'); END");
 assert.throws(()=>c.executeForRider({id:'owned',commandId:'owned-create',action:'request',expectedRevision:0,input:request},{id:'real',role:'rider'},now));
 assert.equal(db.prepare('SELECT count(*) AS n FROM booking_state').get().n,0);
 assert.equal(db.prepare('SELECT count(*) AS n FROM booking_commands').get().n,0);
});

test('generic coordinator HTTP route rejects caller-supplied financial verification and unknown paths',async t=>{
 const {storage,db,cmd}=fixture(t),c=new BookingCoordinator({storage});
 cmd('a','request',0,request);cmd('a','approve',1,approval);
 const send=(path,action,input)=>c.fetch(new Request('https://internal.invalid'+path,{method:'POST',body:JSON.stringify({id:'a',commandId:'forged-'+action,expectedRevision:2,action,input})}));
 for(const action of ['confirm','settle','standard_settle'])assert.equal((await send('/',action,{payment,verified:true,reference:'fake',amountCents:6000})).status,403);
 for(const path of ['/unknown','/rider-payment','/finance','/driver-payment'])assert.equal((await send(path,'cancel',{reason:'driver'})).status,404);
 assert.equal(db.prepare("SELECT revision FROM booking_state WHERE id='a'").get().revision,2);
 assert.equal(db.prepare('SELECT count(*) AS n FROM payment_references').get().n,0);
});
test('owned booking cannot be confirmed or settled by generic execute even with forged verified flag',t=>{
 const {storage,db}=fixture(t),c=new BookingCoordinator({storage});
 const actor={id:'real',role:'rider'};
 assert.equal(c.executeForRider({id:'a',commandId:'new',expectedRevision:0,action:'request',input:request},actor,now).ok,true);
 assert.equal(c.execute({id:'a',commandId:'approve',expectedRevision:1,action:'approve',input:approval},now).ok,true);
 assert.equal(c.execute({id:'a',commandId:'fake',expectedRevision:2,action:'confirm',input:{payment}},now+m).ok,false);
 assert.equal(c.execute({id:'a',commandId:'fake-settle',expectedRevision:2,action:'settle',input:{verified:true,reference:'fake',amountCents:6000}},now+m).ok,false);
 assert.equal(db.prepare('SELECT count(*) AS n FROM payment_references').get().n,0);
 const verified=verifiedReservation(storage,'a');
 assert.equal(verified.coordinator.finalizeReservationPayment(verified.input,now+m).confirmed,true);
});

// Real operator timing is independent of the staging fixture's simulated clock.
const operator={id:'driver-a',role:'driver'};
function ready(t){const f=fixture(t);f.cmd('real','request',0,request);f.cmd('real','approve',1,approval);assert.equal(f.cmd('real','confirm',2,{payment},now+m).ok,true);return {...f,timing:(action,expectedRevision,at,extra={},actor=operator)=>f.lock.executeOperationalTiming({id:'real',action,expectedRevision,commandId:'real-'+action,...extra},actor,at)}}
test('operational early arrival uses scheduled start, actual finish, and exact 15-minute rounding',t=>{
 const f=ready(t);
 assert.equal(f.timing('arrive',3,pickup-16*m).ok,false);
 const arrival=f.timing('arrive',3,pickup-10*m);assert.equal(arrival.ok,true);assert.equal(arrival.booking.driverPresentMs,pickup-10*m);
 assert.deepEqual(f.timing('arrive',3,pickup-9*m),arrival);
 assert.equal(f.timing('start',4,pickup-m).ok,false);
 assert.equal(f.cmd('real','start',4,{driverPresentMs:pickup-100*m},pickup).ok,false);
 const start=f.timing('start',4,pickup+5*m);assert.equal(start.booking.startMs,pickup);
 const finish=f.timing('finish',5,pickup+61*m);assert.equal(finish.booking.endMs,pickup+61*m);assert.equal(finish.booking.finalFare.billableMinutes,75);assert.equal(finish.booking.finalFare.balanceCents,1500);
 assert.deepEqual(f.timing('finish',5,pickup+62*m),finish);
});
test('operational late arrival begins at recorded availability; no client time injection or generic bypass',t=>{
 const f=ready(t);
 assert.equal(f.timing('start',3,pickup+20*m).ok,false);
 assert.equal(f.timing('arrive',3,pickup+20*m,{driverPresentMs:pickup}).ok,false);
 assert.equal(f.timing('arrive',3,pickup+20*m,{}, {id:'rider-a',role:'rider'}).ok,false);
 assert.equal(f.cmd('real','operational_arrive',3,{},pickup+20*m).ok,false);
 assert.equal(f.timing('arrive',3,pickup+20*m).ok,true);
 assert.equal(f.timing('start',4,pickup+25*m).booking.startMs,pickup+20*m);
 assert.equal(f.cmd('real','finish',5,{},pickup+100*m).ok,false);
 assert.equal(f.timing('finish',5,pickup+19*m).ok,false);
 const result=f.timing('finish',5,pickup+80*m);assert.equal(result.booking.finalFare.totalCents,6000);assert.equal(result.booking.status,'completed');
});
test('operational no-show uses recorded driver arrival and required waiting period',t=>{
 const f=ready(t);
 assert.equal(f.timing('no_show',3,pickup+30*m).ok,false);
 assert.equal(f.timing('arrive',3,pickup+5*m).ok,true);
 assert.equal(f.cmd('real','cancel',4,{reason:'no_show',driverPresentMs:pickup},pickup+16*m).ok,false);
 assert.equal(f.timing('no_show',4,pickup+19*m).ok,false);
 const result=f.timing('no_show',4,pickup+20*m);assert.equal(result.ok,true);assert.equal(result.booking.status,'cancelled');assert.equal(result.booking.refundDueCents,0);
});

test('owner board and rider view use private ownership and safe projections',t=>{
 const f=fixture(t),actor={role:'rider',id:'rider-a'},other={role:'rider',id:'rider-b'};
 const make=(id,a)=>f.lock.executeForRider({id,commandId:id+'-request',action:'request',expectedRevision:0,input:request},a,now);
 assert.equal(make('owned-a',actor).ok,true);assert.equal(make('owned-b',other).ok,true);
 assert.equal(f.lock.readOperationalBoard(actor,now),null);
 assert.equal(f.lock.readOperationalBoard({role:'owner',id:'owner-a'},now).bookings.length,2);
 assert.deepEqual(f.lock.readOwnedExcursions(actor,now).bookings.map(x=>x.id),['owned-a']);
 assert.deepEqual(f.lock.readOwnedExcursions(other,now).bookings.map(x=>x.id),['owned-b']);
 assert.equal(f.lock.readOwnedExcursions({role:'owner',id:'owner-a'},now),null);
});

test('general rider submission records terms acknowledgement once with authoritative time',t=>{
 const {lock}=fixture(t),actor={id:'rider-a',role:'rider'};
 const c={id:'general',commandId:'general-request',expectedRevision:0,action:'request',input:{...request,acknowledged:true}};
 assert.equal(lock.executeGeneralRiderRequest({...c,input:{...c.input,acknowledged:false}},actor,now).ok,false);
 const result=lock.executeGeneralRiderRequest(c,actor,now);assert.equal(result.ok,true);assert.equal(result.booking.termsAcknowledgedMs,now);
 assert.deepEqual(lock.executeGeneralRiderRequest(c,actor,now+m),result);
 assert.equal(lock.executeGeneralRiderRequest({...c,id:'past',commandId:'past-request'},actor,pickup).ok,false);
});

test('standard reschedule atomically replaces only a confirmed dispatch slot and rejects excursion conflicts',t=>{
 const {cmd,db}=fixture(t);
 assert.equal(cmd('standard','standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:5*m}).ok,true);
 cmd('excursion','request',0,{...request,pickupMs:pickup+90*m});assert.equal(cmd('excursion','approve',1,approval).ok,true);
 assert.equal(cmd('standard','standard_reschedule',1,{startMs:pickup+90*m,endMs:pickup+120*m,bufferMs:5*m}).ok,false);
 assert.equal(db.prepare("SELECT start_ms FROM reservations WHERE id='standard'").get().start_ms,pickup);
 assert.equal(cmd('standard','standard_reschedule',1,{startMs:pickup+15*m,endMs:pickup+45*m,bufferMs:5*m}).ok,true);
 assert.equal(cmd('standard','standard_start',2,{},pickup+15*m).ok,true);
 assert.equal(cmd('standard','standard_reschedule',3,{startMs:pickup+20*m,endMs:pickup+60*m,bufferMs:5*m}).ok,false);
});

test('owner review is atomic, restricted to acknowledged requested excursions and replay safe',t=>{
 const {lock,db}=fixture(t);const actor={role:'owner',id:'owner'},rider={role:'rider',id:'rider-test'},terms={holdMinutes:60,bufferMinutes:15};
 for(const id of ['a','b'])assert.equal(lock.executeGeneralRiderRequest({id,action:'request',commandId:id+'-request',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 const a={id:'a',action:'approve',commandId:'a-review',expectedRevision:1,reviewed:true,repositionMinutes:15};
 assert.equal(lock.executeOwnerExcursionReview(a,rider,terms,now).ok,false);
 const first=lock.executeOwnerExcursionReview(a,actor,terms,now);assert.equal(first.booking.status,'awaiting_payment');assert.equal(first.booking.paidCents,0);
 assert.deepEqual(lock.executeOwnerExcursionReview(a,actor,terms,now+1),first);
 assert.equal(lock.executeOwnerExcursionReview({...a,id:'b',commandId:'b-review'},actor,terms,now).ok,false);
 assert.equal(lock.executeOwnerExcursionReview({id:'a',action:'decline',commandId:'decline-a',expectedRevision:2},actor,terms,now).ok,false);
 assert.equal(lock.executeOwnerExcursionReview({id:'b',action:'decline',commandId:'decline-b',expectedRevision:1},actor,terms,now).booking.status,'cancelled');
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,1);
});

test('owned hosted payment cannot create or verify another rider payment',async t=>{
 const {lock}=fixture(t),rider={role:'rider',id:'rider-a'},other={role:'rider',id:'rider-b'},owner={role:'owner',id:'owner'};
 assert.equal(lock.executeGeneralRiderRequest({id:'excursion-a',action:'request',commandId:'request-a',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 assert.equal(lock.executeOwnerExcursionReview({id:'excursion-a',action:'approve',commandId:'review-a',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,{holdMinutes:60,bufferMinutes:15},now).ok,true);
 await assert.rejects(lock.beginHostedReservation({bookingId:'excursion-a',actor:other},now));
 const intent=await lock.beginHostedReservation({bookingId:'excursion-a',actor:rider},now);assert.equal(intent.amountCents,6000);
 assert.equal(lock.reserveHostedVerification('excursion-a','reservation',now),true);assert.equal(lock.reserveHostedVerification('excursion-a','reservation',now+1000),false);assert.equal(lock.reserveHostedVerification('excursion-a','reservation',now+15000),true);
});

test('production owned hosted checkout composes durable reservation and balance without a real provider',async t=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_NOTIFICATIONS_ENABLED:'true',EXCURSION_NOTIFICATIONS_READY:'true',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENTS_READY:'true',EXCURSION_SHARED_DISPATCH_READY:'true'};
 const {lock,cmd,db}=fixture(t,env),actor={role:'rider',id:'rider-a'},owner={role:'owner',id:'owner'},bookingId='excursion-test';
 assert.equal(lock.executeGeneralRiderRequest({id:bookingId,action:'request',commandId:'request-test',expectedRevision:0,input:{...request,acknowledged:true}},actor,now).ok,true);
 assert.equal(lock.executeOwnerExcursionReview({id:bookingId,action:'approve',commandId:'review-test',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,{holdMinutes:60,bufferMinutes:15},now).ok,true);
 let creates=0,at=now;
 const squareFactory=({purpose})=>{
  const checkout={linkId:purpose+'-link',orderId:purpose+'-order',locationId:'test-location',url:'https://square.link/u/'+purpose};
  const create=async intent=>{creates++;assert.equal(intent.amountCents,6000);return checkout};
  const inspect=async(intent,c)=>({status:'paid',payment:{reference:purpose+'-payment',...c,amountCents:intent.amountCents,method:'square',verified:true}});
  return purpose==='reservation'?{createReservationLink:create,inspectReservation:inspect}:{createBalanceLink:create,inspectBalance:inspect};
 };
 const run=(purpose,action,who=actor)=>runOwnedHostedPayment({env,coordinator:lock,actor:who,bookingId,purpose,action,now:()=>at,squareFactory});
 assert.equal((await run('reservation','open',{role:'rider',id:'rider-b'})).status,'unavailable');
 assert.equal((await run('reservation','open')).status,'created');assert.equal((await run('reservation','open')).status,'created');assert.equal(creates,1);
 assert.equal((await run('reservation','verify')).status,'confirmed');
 assert.equal(cmd(bookingId,'start',3,{driverPresentMs:pickup},pickup).ok,true);
 assert.equal(cmd(bookingId,'finish',4,{},pickup+120*m).booking.finalFare.balanceCents,6000);
 at=pickup+120*m;
 assert.equal((await run('balance','open')).status,'created');assert.equal(creates,2);
 assert.equal((await run('balance','verify')).status,'paid_in_full');
 const context=lock.readOwnedContext(bookingId,actor);assert.equal(context.booking.status,'completed');assert.equal(context.booking.finalFare.balanceCents,0);
 assert.equal(db.prepare('SELECT recipient FROM booking_notifications WHERE event_key=?').get('excursion:'+bookingId+':6').recipient,actor.id);
});
test('rider cancellation is ownership-bound and replay safe; owner may cancel independently',t=>{
 const {lock}=fixture(t),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider-a'},other={role:'rider',id:'rider-b'};
 for(const id of ['a','b'])assert.equal(lock.executeGeneralRiderRequest({id,action:'request',commandId:id+'-request',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 const command={id:'a',commandId:'a-cancel',expectedRevision:1};
 assert.equal(lock.executeExcursionCancellation(command,other,now).ok,false);
 const result=lock.executeExcursionCancellation(command,rider,now);assert.equal(result.booking.status,'cancelled');assert.equal(result.booking.cancelReason,'rider');assert.deepEqual(lock.executeExcursionCancellation(command,rider,now+1),result);
 assert.equal(lock.executeExcursionCancellation({id:'b',commandId:'b-cancel',expectedRevision:1},owner,now).booking.cancelReason,'driver');
});
test('production cancellation creates the policy refund obligation, verified refund is applied once',async t=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_NOTIFICATIONS_ENABLED:'true',EXCURSION_NOTIFICATIONS_READY:'true',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENTS_READY:'true',EXCURSION_LIVE_REFUNDS_ENABLED:'true',EXCURSION_SHARED_DISPATCH_READY:'true',EXCURSION_OWNER_EMAIL:'owner@example.test'};
 const {lock,db}=fixture(t,env),actor={role:'rider',id:'rider-a'},owner={role:'owner',id:'owner@example.test'},bookingId='excursion-refund';
 assert.equal(lock.executeGeneralRiderRequest({id:bookingId,action:'request',commandId:'request-refund',expectedRevision:0,input:{...request,pickupMs:pickup+2*86400000,acknowledged:true}},actor,now).ok,true);
 assert.equal(lock.executeOwnerExcursionReview({id:bookingId,action:'approve',commandId:'review-refund',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,{holdMinutes:60,bufferMinutes:15},now).ok,true);
 const checkout={linkId:'link',orderId:'order',locationId:'location',url:'https://square.link/u/test'};
 const squareFactory=()=>({createReservationLink:async()=>checkout,inspectReservation:async()=>({status:'paid',payment:{reference:'payment',...checkout,amountCents:6000,method:'square',verified:true}})});
 const run=action=>runOwnedHostedPayment({env,coordinator:lock,actor,bookingId,purpose:'reservation',action,now:()=>now,squareFactory});
 assert.equal((await run('open')).status,'created');assert.equal((await run('verify')).status,'confirmed');
 const cancel=lock.executeExcursionCancellation({id:bookingId,commandId:'cancel-refund',expectedRevision:3},actor,now);assert.equal(cancel.booking.refundDueCents,6000);
 let refunds=0;const drain=()=>runLiveRefundQueue({env,coordinator:lock,actor:owner,squareFactory:()=>({refundReservation:async intent=>{refunds++;assert.equal(intent.paymentId,'payment');assert.equal(intent.amountCents,6000);return {reference:'refund',paymentId:'payment',amountCents:6000,status:'COMPLETED',verified:true}}})});
 assert.deepEqual(await drain(),{completed:1,pending:0,review:0});assert.deepEqual(await drain(),{completed:0,pending:0,review:0});assert.equal(refunds,1);assert.equal(lock.readOwnedContext(bookingId,actor).booking.refundStatus,'completed');
 assert.equal(db.prepare('SELECT recipient FROM booking_notifications WHERE event_key=?').get('excursion:'+bookingId+':5').recipient,actor.id);
 assert.deepEqual(await runLiveCheckoutMaintenance({env,coordinator:lock,actor:owner,now:()=>now,squareFactory:()=>({inspectReservation:()=>assert.fail()})}),{closed:0,refundPending:0,review:0});
});


test('expired hold renewal is owner only, atomic, replay safe and preserves original fare/window',t=>{
 const {lock,db,cmd}=fixture(t),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider-a'},terms={holdMinutes:60,bufferMinutes:15};
 const create=id=>lock.executeGeneralRiderRequest({id,action:'request',commandId:id+'-request',expectedRevision:0,input:{...request,acknowledged:true}},rider,now);
 assert.equal(create('a').ok,true);
 const initial=lock.executeOwnerExcursionReview({id:'a',action:'approve',commandId:'a-approve',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,terms,now);
 const at=now+61*m,renew={id:'a',action:'renew',commandId:'a-renew',expectedRevision:2};
 assert.equal(lock.readOperationalBoard(owner,now).bookings[0].renewalAvailable,undefined);
 assert.equal(lock.readOperationalBoard(owner,at).bookings[0].renewalAvailable,true);
 assert.equal(lock.executeOwnerExcursionReview(renew,rider,terms,at).ok,false);
 assert.equal(lock.execute({...renew,input:{holdMinutes:60}},at).ok,false);
 assert.equal(lock.executeOwnerExcursionReview(renew,owner,terms,now).ok,false);
 const result=lock.executeOwnerExcursionReview(renew,owner,terms,at);
 assert.equal(result.ok,true);assert.equal(result.booking.paidCents,0);assert.equal(result.booking.holdExpiresMs,pickup);
 assert.deepEqual(result.booking.window,initial.booking.window);
 assert.deepEqual(lock.executeOwnerExcursionReview(renew,owner,terms,at+1),result);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM reservations').get().n,1);
});
test('expired renewal fails when another booking claimed the slot or a prior payment is unresolved',async t=>{
 const {lock,cmd}=fixture(t),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider-a'},terms={holdMinutes:60,bufferMinutes:15},at=now+61*m;
 const create=id=>lock.executeGeneralRiderRequest({id,action:'request',commandId:id+'-request',expectedRevision:0,input:{...request,acknowledged:true}},rider,now);
 assert.equal(create('a').ok,true);
 assert.equal(lock.executeOwnerExcursionReview({id:'a',action:'approve',commandId:'a-approve',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,terms,now).ok,true);
 assert.equal(cmd('standard','standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:5*m},at).ok,true);
 const renew={id:'a',action:'renew',commandId:'a-renew',expectedRevision:2};
 assert.equal(lock.executeOwnerExcursionReview(renew,owner,terms,at).ok,false);
 assert.equal(cmd('standard','standard_cancel',1,{},at).ok,true);
 // A separate booking with any unresolved provider attempt cannot be renewed.
 const b=fixture(t).lock;
 assert.equal(b.executeGeneralRiderRequest({id:'a',action:'request',commandId:'a-request',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 assert.equal(b.executeOwnerExcursionReview({id:'a',action:'approve',commandId:'a-approve',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,terms,now).ok,true);
 await b.beginHostedReservation({bookingId:'a',actor:rider},now+1);
 assert.equal(b.executeOwnerExcursionReview(renew,owner,terms,at).ok,false);
});

test('terminal history is separated from active dispatch and unresolved payment cannot be hidden',t=>{
 const {lock,db}=fixture(t),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider-a'};
 for(const id of ['plain','fenced','saved']){
  assert.equal(lock.executeGeneralRiderRequest({id,action:'request',commandId:id+'-request',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 }
 // Simulate durable unresolved provider claims without calling an external service.
 db.prepare('INSERT INTO alternate_payment_approvals VALUES (?,?)').run('fenced',JSON.stringify({bookingId:'fenced',method:'cash',purpose:'reservation',amountCents:6000,revision:1,expiresMs:now+m}));
 lock.paymentAttempts.begin({bookingId:'saved',riderId:rider.id,attemptId:'saved-attempt'});
 for(const id of ['plain','fenced','saved'])assert.equal(lock.executeExcursionCancellation({id,commandId:id+'-cancel',expectedRevision:1},owner,now+1).ok,true);
 const b=lock.readOperationalBoard(owner,now+2);assert.equal(b.bookings.length,0);
 const checks=Object.fromEntries(b.history.map(v=>[v.id,v.paymentReviewRequired]));
 assert.deepEqual(checks,{fenced:true,plain:false,saved:true});
 assert.equal(lock.readOwnedExcursions(rider,now+2).bookings.find(v=>v.id==='plain').paymentReviewRequired,false);
 assert.equal(lock.readOwnedExcursions({role:'rider',id:'rider-b'},now+2).bookings.length,0);
});

test('renewal queues exactly one rider update, and provider drain is consent gated',async t=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_NOTIFICATIONS_ENABLED:'true',EXCURSION_NOTIFICATIONS_READY:'true'};
 const {lock,db}=fixture(t,env),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider-a'},terms={holdMinutes:60,bufferMinutes:15};
 assert.equal(lock.executeGeneralRiderRequest({id:'renew-test',action:'request',commandId:'req',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 assert.equal(lock.executeOwnerExcursionReview({id:'renew-test',action:'approve',commandId:'approve',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,terms,now).ok,true);
 const at=now+61*m,cmd={id:'renew-test',action:'renew',commandId:'renew',expectedRevision:2};
 const result=lock.executeOwnerExcursionReview(cmd,owner,terms,at);assert.equal(result.ok,true);
 assert.deepEqual(lock.executeOwnerExcursionReview(cmd,owner,terms,at+1),result);
 const key='excursion:renew-test:3',rows=db.prepare('SELECT * FROM booking_notifications WHERE event_key=?').all(key);
 assert.equal(rows.length,1);assert.equal(rows[0].recipient,rider.id);assert.equal(rows[0].kind,'rider_update');
 const delivered=[];await lock.notices.drain({send:async r=>{delivered.push(r.event_key);return 'accepted'},canPush:async id=>id===rider.id,clock:()=>at+2});
 assert.deepEqual(delivered,[key]);assert.equal(db.prepare('SELECT state FROM booking_notifications WHERE event_key=?').get(key).state,'accepted');
});

test('owner excursion amendment is revision-bound, idempotent, and preserves payment and conflicting holds',t=>{
 const {lock,db,cmd}=fixture(t),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider'},pricing={pickupFeeCents:0,minimumMinutes:60,pickupTravelMinutes:15};
 for(const [id,offset] of [['a',0],['b',180*m]]){
  assert.equal(lock.executeGeneralRiderRequest({id,action:'request',commandId:id+'-request',expectedRevision:0,input:{...request,pickupMs:pickup+offset,acknowledged:true}},rider,now).ok,true);
  assert.equal(lock.executeOwnerExcursionReview({id,action:'approve',commandId:id+'-approve',expectedRevision:1,reviewed:true,repositionMinutes:15},owner,{holdMinutes:60,bufferMinutes:15},now).ok,true);
 }
 const change={id:'a',action:'amend',commandId:'edit-a',expectedRevision:2,reviewed:true,patch:{durationMinutes:135},estimateCents:null};
 assert.equal(lock.executeOwnerExcursionAmend(change,rider,pricing,now).ok,false);
 assert.deepEqual(lock.executeOwnerExcursionAmend(change,owner,pricing,now),{status:'quote_changed',estimateCents:13500});
 const approved={...change,estimateCents:13500};
 const result=lock.executeOwnerExcursionAmend(approved,owner,pricing,now);
 assert.deepEqual(result,{ok:true,revision:3});
 assert.deepEqual(lock.executeOwnerExcursionAmend(approved,owner,pricing,now+1),result);
 assert.equal(lock.executeOwnerExcursionAmend({...approved,commandId:'stale'},owner,pricing,now).ok,false);
 assert.equal(lock.executeOwnerExcursionAmend({...approved,commandId:'conflict',expectedRevision:3,patch:{durationMinutes:180},estimateCents:18000},owner,pricing,now).ok,false);
 const row=lock.readOwnerExcursionAmendment(owner,'a');
 assert.equal(row.booking.durationMinutes,135);assert.equal(row.booking.paidCents,0);assert.equal(row.booking.holdExpiresMs,now+60*m);
 assert.equal(db.prepare("SELECT count(*) AS n FROM excursion_owner_amendments").get().n,1);
 assert.equal(db.prepare("SELECT end_ms FROM reservations WHERE id='a'").get().end_ms,pickup+150*m);
});

test('unpaid cancelled excursion can return to request; previous cancellation and revision survive',t=>{
 const {lock,db}=fixture(t),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider'};
 const id='cancelled-a';
 assert.equal(lock.executeGeneralRiderRequest({id,action:'request',commandId:'request-a',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 assert.equal(lock.executeOwnerExcursionReview({id,action:'decline',commandId:'decline-a',expectedRevision:1},owner,{holdMinutes:60,bufferMinutes:15},now).ok,true);
 const c={id,action:'amend',commandId:'correct-a',expectedRevision:2,reviewed:true,patch:{status:'requested'},estimateCents:null};
 assert.equal(lock.executeOwnerExcursionAmend(c,owner,null,now+1).ok,true);
 assert.equal(lock.readOwnerExcursionAmendment(owner,id).booking.status,'requested');
 assert.equal(JSON.parse(db.prepare('SELECT previous_record FROM excursion_owner_amendments').get().previous_record).status,'cancelled');
 assert.equal(db.prepare('SELECT count(*) n FROM reservations').get().n,0);
});

test('excursion customer contact is owner-only, verified against linked rider, and absent from booking projection',t=>{
 const {lock,db}=fixture(t),owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider-test'},id='contact-a';
 assert.equal(lock.executeGeneralRiderRequest({id,action:'request',commandId:'request-contact',expectedRevision:0,input:{...request,acknowledged:true}},rider,now).ok,true);
 const c={id,action:'amend',commandId:'contact-a',expectedRevision:1,reviewed:true,patch:{customerName:'Verified customer',contactPhone:'+14055550100'},estimateCents:null};
 assert.equal(lock.executeOwnerExcursionAmend(c,owner,null,now,'rider-other').ok,false);
 assert.equal(lock.executeOwnerExcursionAmend(c,owner,null,now,rider.id).ok,true);
 assert.deepEqual(lock.readOwnerExcursionContact(owner,id),c.patch);
 assert.equal(lock.readOwnerExcursionContact(rider,id),null);
 assert.equal(JSON.stringify(lock.readOwnedExcursions(rider,now)).includes('4055550100'),false);
 assert.equal(db.prepare('SELECT record FROM booking_projection WHERE id=?').get(id).record.includes('4055550100'),false);
});
