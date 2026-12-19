import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {createHostedCheckoutWorkflow} from './hosted-checkout-intents.mjs';
import {readFinancialPage,readRiderPayment} from './financial-reconciliation.mjs';
import {RefundService} from './refund-service.mjs';
import {drainRefundQueue} from './refund-queue.mjs';
const m=60000,pickup=1000*m,now=pickup-120*m,actor={id:'owner',role:'owner'};
const request={pickupMs:pickup,durationMinutes:60,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}};
const checkout={linkId:'link',orderId:'order',locationId:'loc',url:'https://sandbox.square.link/u/test'};
const verified={reference:'payment',orderId:'order',linkId:'link',locationId:'loc',amountCents:6000,method:'square',verified:true};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage});
 const cmd=(id,action,expectedRevision,input={},at=now)=>c.execute({id,action,expectedRevision,input,commandId:id+'-'+action},at);
 const approve=(id='ride',p=pickup)=>{assert.equal(cmd(id,'request',0,{...request,pickupMs:p}).ok,true);assert.equal(cmd(id,'approve',1,{repositionMinutes:15,bufferMinutes:15}).ok,true)};
 const begin=(id='ride',who=actor,at=now)=>c.beginHostedReservation({bookingId:id,actor:who},at);
 const flow=createHostedCheckoutWorkflow({ledger:c.hostedCheckout,beginEligible:id=>begin(id),square:{async createReservationLink(){return checkout},async readReservationPayment(){return verified}}});
 const confirm=at=>c.finalizeHostedReservation({bookingId:'ride',paymentReference:'payment'},at);
 const chargeIntent=(id='ride')=>({bookingId:id,purpose:'reservation',cardId:'card',customerId:'customer',amountCents:6000,bookingReference:id,consentId:'consent',authorized:true,idempotencyKey:'key-'+id});
 const record=()=>JSON.parse(db.prepare("SELECT record FROM booking_state WHERE id='ride'").get().record);
 return {db,storage,c,cmd,approve,begin,flow,confirm,chargeIntent,record};
}
test('owner creates hosted checkout only for current approved hold, without customer login',async t=>{
 const f=fixture(t);await assert.rejects(f.begin());
 assert.equal(f.cmd('ride','request',0,request).ok,true);await assert.rejects(f.begin());
 assert.equal(f.cmd('ride','approve',1,{repositionMinutes:15,bufferMinutes:15}).ok,true);
 await assert.rejects(f.begin('ride',{role:'rider',id:'rider'}));await assert.rejects(f.begin('ride',actor,now+60*m));
 const [a,b]=await Promise.all([f.begin(),f.begin()]);assert.deepEqual(a,b);assert.equal(a.amountCents,6000);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM hosted_checkout_intents').get().n,1);
});
test('hosted checkout and saved card claim exclude each other including legacy confirmation',async t=>{
 const f=fixture(t);f.approve();await f.begin();
 assert.throws(()=>f.c.paymentAttempts.begin({bookingId:'ride',riderId:'r',attemptId:'a'}));
 assert.throws(()=>f.c.paymentIntents.prepare(f.chargeIntent()));
 assert.equal(f.cmd('ride','confirm',2,{payment:{reference:'fake',amountCents:6000,verified:true,method:'square',hostedCheckoutVerified:true}}).ok,false);
 f.approve('other',pickup+180*m);f.c.paymentAttempts.begin({bookingId:'other',riderId:'r',attemptId:'b'});await assert.rejects(f.begin('other'));
 f.approve('third',pickup+360*m);f.c.paymentIntents.prepare(f.chargeIntent('third'));await assert.rejects(f.begin('third'));
});
test('verified hosted payment confirms once, creates correct finance view and no saved-card consent',async t=>{
 const f=fixture(t);f.approve();await f.flow.create('ride');
 assert.throws(()=>f.confirm(now+m));assert.equal(readFinancialPage(f.c.sql).items[0].reviewRequired,true);
 await f.flow.verify('ride','payment');assert.deepEqual(f.confirm(now+m),{confirmed:true,refundPending:false});
 assert.deepEqual(f.confirm(now+2*m),{confirmed:true,refundPending:false});
 assert.equal(f.record().status,'confirmed');assert.equal(f.record().reservationChannel,'hosted_checkout');assert.equal(f.record().paidCents,6000);
 assert.equal(f.c.paymentIntents.get('ride','reservation'),null);assert.equal(f.c.paymentAttempts.get('ride'),null);
 assert.equal(f.db.prepare("SELECT state FROM reservations WHERE id='ride'").get().state,'confirmed');
 const page=readFinancialPage(f.c.sql);assert.equal(page.items[0].status,'deposit_received');assert.equal(page.pageTotals.recordedReceiptsCents,6000);assert.equal(readRiderPayment(f.c.sql,'ride').receivedCents,6000);
});
test('late hosted payment queues a full refund and completes through existing verified refund queue',async t=>{
 const f=fixture(t);f.approve();await f.flow.create('ride');await f.flow.verify('ride','payment');
 assert.deepEqual(f.confirm(now+61*m),{confirmed:false,refundPending:true});
 assert.equal(f.record().paidCents,0);
 assert.deepEqual(f.c.refundObligation('ride'),{bookingId:'ride',paymentId:'payment',amountCents:6000,authorized:true});
 const result={reference:'refund',paymentId:'payment',amountCents:6000,status:'COMPLETED',verified:true};
 const service=new RefundService({storage:f.storage,square:{async refundReservation(){return result},async readRefund(){return result}},loadObligation:id=>f.c.refundObligation(id)});
 assert.deepEqual(await drainRefundQueue({coordinator:f.c,service}),{completed:1,pending:0,review:0});
 assert.equal(f.record().refundedCents,6000);assert.equal(f.record().status,'cancelled');assert.equal(readFinancialPage(f.c.sql).items[0].status,'refunded');
 assert.deepEqual(f.confirm(now+62*m),{confirmed:false,refundPending:false});
});
test('cancelled before payment or eligible cancellation after payment queues full refund',async t=>{
 const f=fixture(t);f.approve();await f.flow.create('ride');
 assert.equal(f.cmd('ride','cancel',2,{reason:'driver'},now+m).ok,true);
 await f.flow.verify('ride','payment');assert.equal(f.confirm(now+2*m).refundPending,true);
 const g=fixture(t);g.approve();await g.flow.create('ride');await g.flow.verify('ride','payment');assert.equal(g.confirm(now+m).confirmed,true);
 assert.equal(g.cmd('ride','cancel',3,{reason:'driver'},now+2*m).ok,true);assert.equal(g.c.refundObligation('ride').amountCents,6000);
});
test('hosted confirmation rolls back dispatch and payment reference if disposition write fails',async t=>{
 const f=fixture(t);f.approve();await f.flow.create('ride');await f.flow.verify('ride','payment');
 f.db.exec("CREATE TRIGGER fail_hosted BEFORE INSERT ON reservation_payment_dispositions BEGIN SELECT RAISE(ABORT,'injected'); END");
 assert.throws(()=>f.confirm(now+m));assert.equal(f.record().status,'awaiting_payment');assert.equal(f.db.prepare("SELECT state FROM reservations WHERE id='ride'").get().state,'hold');
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM payment_references').get().n,0);
 f.db.exec('DROP TRIGGER fail_hosted');assert.equal(f.confirm(now+m).confirmed,true);
});

test('hosted closure authorization requires cancelled or elapsed reservation',async t=>{
 const f=fixture(t);f.approve();await f.flow.create('ride');
 assert.throws(()=>f.c.hostedCheckout.markClosing('ride',()=>f.c.assertHostedClosureEligible('ride',now+m)));
 assert.equal(f.c.hostedCheckout.get('ride').closeState,null);
 f.c.hostedCheckout.markClosing('ride',()=>f.c.assertHostedClosureEligible('ride',now+60*m));
 assert.equal(f.c.hostedCheckout.get('ride').closeState,'closing');
});
