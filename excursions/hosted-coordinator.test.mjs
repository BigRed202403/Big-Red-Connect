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

import {createSquareHostedCheckout} from './square-hosted-checkout.mjs';
const balanceCheckout={linkId:'balance-link',orderId:'balance-order',locationId:'loc',url:'https://sandbox.square.link/u/balance'};
const balanceProof={reference:'balance-payment',orderId:'balance-order',linkId:'balance-link',locationId:'loc',amountCents:1500,method:'square',verified:true};
async function dueBalance(t){
 const f=fixture(t);f.approve();await f.flow.create('ride');await f.flow.verify('ride','payment');assert.equal(f.confirm(now+m).confirmed,true);
 assert.equal(f.cmd('ride','start',3,{driverPresentMs:pickup},pickup).ok,true);
 const finish=f.cmd('ride','finish',4,{},pickup+61*m);assert.equal(finish.booking.finalFare.balanceCents,1500);
 const begin=(who=actor)=>f.c.beginHostedBalance({bookingId:'ride',actor:who},pickup+61*m);
 const flow=createHostedCheckoutWorkflow({ledger:f.c.hostedBalance,beginEligible:()=>begin(),square:{async createBalanceLink(){return balanceCheckout},async readBalancePayment(){return balanceProof}}});
 return {...f,begin,flow,finalize:()=>f.c.finalizeHostedBalance({bookingId:'ride',paymentReference:balanceProof.reference},pickup+62*m)};
}
test('hosted balance uses authoritative final fare and completes exact receipt without saved card',async t=>{
 const f=await dueBalance(t);await assert.rejects(f.begin({role:'rider',id:'rider'}));
 const i=await f.begin();assert.equal(i.amountCents,1500);assert.equal(i.purpose,'balance');assert.notEqual(i.bookingReference,f.c.hostedCheckout.get('ride').intent.bookingReference);
 assert.deepEqual(await f.flow.create('ride'),balanceCheckout);
 assert.throws(()=>f.finalize());await f.flow.verify('ride',balanceProof.reference);
 const result=f.finalize();assert.equal(result.booking.paidCents,7500);assert.equal(result.booking.balanceChannel,'hosted_checkout');
 assert.equal(result.booking.status,'completed');assert.deepEqual(f.finalize(),result);
 assert.equal(f.c.paymentIntents.get('ride','balance'),null);
 const page=readFinancialPage(f.c.sql);assert.equal(page.items[0].status,'paid');assert.equal(page.pageTotals.recordedReceiptsCents,7500);assert.equal(page.pageTotals.verifiedSquarePaymentCount,2);
 assert.equal(readRiderPayment(f.c.sql,'ride').receiptAvailable,true);
});
test('hosted balance and saved-card balance claims are exclusive in both directions',async t=>{
 const f=await dueBalance(t);await f.begin();
 const saved={...f.chargeIntent(),purpose:'balance',amountCents:1500};
 assert.throws(()=>f.c.paymentIntents.prepare(saved));
 assert.equal(f.cmd('ride','settle',5,{amountCents:1500,reference:'fake',verified:true},pickup+62*m).ok,false);
 const g=await dueBalance(t);g.c.paymentIntents.prepare(saved);await assert.rejects(g.begin());
});
test('balance cannot reuse reservation checkout identity or payment reference',async t=>{
 const f=await dueBalance(t);await f.begin();f.c.hostedBalance.markSubmitted('ride');
 assert.throws(()=>f.c.hostedBalance.markCreated('ride',checkout));
 f.c.hostedBalance.markCreated('ride',balanceCheckout);
 assert.throws(()=>f.c.hostedBalance.markVerified('ride',{...balanceProof,reference:'payment'}));
 assert.throws(()=>f.c.hostedBalance.markVerified('ride',{...balanceProof,amountCents:6000}));
});
test('Square sandbox balance adapter verifies variable exact amounts and order identity',async()=>{
 const calls=[],money={amount:1500,currency:'USD'},order={id:'balance-order',location_id:'loc',reference_id:'balance-ref',total_money:money,state:'OPEN'};
 const intent={bookingId:'ride',bookingReference:'balance-ref',idempotencyKey:'balance-key',purpose:'balance',amountCents:1500,authorized:true};
 const client=createSquareHostedCheckout({purpose:'balance',accessToken:'test',locationId:'loc',apiVersion:'2026-01-22',fetcher:async(u,o)=>{
  calls.push({u,method:o.method,body:o.body?JSON.parse(o.body):null});
  if(o.method==='POST')return Response.json({payment_link:{id:'balance-link',order_id:'balance-order',url:balanceCheckout.url}});
  if(u.includes('/payments/'))return Response.json({payment:{id:'balance-payment',order_id:'balance-order',location_id:'loc',status:'COMPLETED',amount_money:money,total_money:money}});
  return Response.json({order});
 }});
 assert.deepEqual(await client.createBalanceLink(intent),balanceCheckout);
 assert.equal(calls[0].body.order.line_items[0].base_price_money.amount,1500);
 assert.deepEqual(await client.readBalancePayment(balanceProof.reference,intent,balanceCheckout),balanceProof);
 await assert.rejects(client.createBalanceLink({...intent,purpose:'reservation'}));await assert.rejects(client.readBalancePayment(balanceProof.reference,{...intent,amountCents:1501},balanceCheckout));
});
test('balance claim unavailable before ride completion or on non-Square final tender',async t=>{
 const f=fixture(t);f.approve();await assert.rejects(f.c.beginHostedBalance({bookingId:'ride',actor},now));
 const alt={reference:'alt',amountCents:6000,verified:true,method:'venmo',establishedCustomer:true,goodPaymentStanding:true,alternateApproved:true};
 assert.equal(f.cmd('ride','confirm',2,{payment:alt},now+m).ok,true);
 assert.equal(f.cmd('ride','start',3,{driverPresentMs:pickup},pickup).ok,true);
 assert.equal(f.cmd('ride','finish',4,{},pickup+61*m).ok,true);
 await assert.rejects(f.c.beginHostedBalance({bookingId:'ride',actor},pickup+62*m));
 assert.equal(f.c.settleExcursionBalance({bookingId:'ride',reference:'alt-balance',method:'venmo',amountCents:1500,confirmedBy:'owner',expectedRevision:5},pickup+62*m).booking.paidCents,7500);
});

import {runHostedBalance} from './staging-hosted-balance.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
test('staging balance workflow settles actual coordinator exactly once after independent provider reads',async t=>{
 const f=await dueBalance(t);
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_SQUARE_BALANCE_ENABLED:'true',EXCURSION_OWNER_EMAIL:actor.id,RESERVATION_LOCK:{idFromName:n=>n}};
 let order,paid=false,creates=0;
 const money={amount:1500,currency:'USD'};
 const square=createSquareHostedCheckout({purpose:'balance',accessToken:'test',locationId:'loc',apiVersion:'2026-01-22',fetcher:async(u,o)=>{
  if(o.method==='POST'){creates++;const body=JSON.parse(o.body);assert.deepEqual(body.order.line_items[0].base_price_money,money);order={id:'balance-order',location_id:'loc',reference_id:body.order.reference_id,total_money:money,state:'OPEN'};return Response.json({payment_link:{id:'balance-link',order_id:order.id,url:balanceCheckout.url}})}
  if(u.includes('/payments/'))return Response.json({payment:{id:'balance-payment',order_id:order.id,location_id:'loc',status:'COMPLETED',amount_money:money,total_money:money}});
  return Response.json({order:paid?{...order,state:'COMPLETED',tenders:[{payment_id:'balance-payment',amount_money:money}]}:order});
 }});
 const run=action=>runHostedBalance({env,ctx:{id:DRIVER_LOCK_KEY},coordinator:f.c,actor,bookingId:'ride',action,now:()=>pickup+62*m,square});
 assert.equal((await run('create')).status,'created');assert.equal((await run('create')).status,'created');assert.equal(creates,1);
 assert.equal((await run('reconcile')).status,'review_required');assert.equal(f.record().paidCents,6000);
 paid=true;assert.equal((await run('reconcile')).status,'settled');assert.equal((await run('reconcile')).status,'settled');
 assert.equal(f.record().paidCents,7500);assert.equal(f.record().status,'completed');assert.equal(f.db.prepare('SELECT count(*) AS n FROM excursion_balance_settlements').get().n,1);
 assert.equal(readRiderPayment(f.c.sql,'ride').receiptAvailable,true);
});

import {runOwnerRefund,REFUND_DEMO_ID} from './staging-owner-refund.mjs';
async function refundFixture(t){
 const f=fixture(t),id=REFUND_DEMO_ID;
 f.approve(id);
 const flow=createHostedCheckoutWorkflow({ledger:f.c.hostedCheckout,beginEligible:()=>f.begin(id),square:{async createReservationLink(){return checkout},async readReservationPayment(){return verified}}});
 await flow.create(id);await flow.verify(id,'payment');
 assert.equal(f.c.finalizeHostedReservation({bookingId:id,paymentReference:'payment'},now+m).confirmed,true);
 assert.equal(f.cmd(id,'cancel',3,{reason:'driver'},now+2*m).ok,true);
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_SQUARE_REFUND_ENABLED:'true',EXCURSION_OWNER_EMAIL:actor.id,RESERVATION_LOCK:{idFromName:n=>n}};
 let submits=0,reads=0,lose=false;
 const result={reference:'refund',paymentId:'payment',amountCents:6000,status:'PENDING',verified:false};
 const square={async refundReservation(i){submits++;assert.equal(i.paymentId,'payment');assert.equal(i.amountCents,6000);if(lose)throw Error('lost');return result},async readRefund(id){reads++;assert.equal(id,'refund');return {...result,status:'COMPLETED',verified:true}}};
 return {...f,run:(action,patch={})=>runOwnerRefund({env,ctx:{id:DRIVER_LOCK_KEY},coordinator:f.c,actor,action,square,...patch}),counts:()=>({submits,reads}),lose:()=>lose=true};
}
test('owner refund submits only once, polls verified refund and synchronizes cancellation',async t=>{
 const f=await refundFixture(t);assert.equal((await f.run('status')).status,'refund_due');
 assert.equal((await f.run('submit')).status,'pending');assert.equal((await f.run('submit')).status,'pending');
 assert.deepEqual(await f.run('reconcile'),{status:'refunded',refundedCents:6000});assert.deepEqual(await f.run('submit'),{status:'refunded',refundedCents:6000});
 assert.deepEqual(f.counts(),{submits:1,reads:1});assert.equal(f.db.prepare('SELECT state FROM refund_queue WHERE booking_id=?').get(REFUND_DEMO_ID).state,'completed');
});
test('lost refund response never triggers duplicate POST and remains review required',async t=>{
 const f=await refundFixture(t);f.lose();assert.equal((await f.run('submit')).status,'review_required');assert.equal((await f.run('submit')).status,'review_required');assert.equal((await f.run('reconcile')).status,'review_required');assert.deepEqual(f.counts(),{submits:1,reads:0});
});
test('refund gate rejects production, wrong owner and wrong coordinator',async t=>{
 const f=await refundFixture(t);for(const patch of [{env:{EXCURSION_ENVIRONMENT:'production'}},{actor:{role:'rider',id:actor.id}},{ctx:{id:'wrong'}},{action:'arbitrary'}])await assert.rejects(f.run('submit',patch));assert.deepEqual(f.counts(),{submits:0,reads:0});
});
