import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {reconcilePaymentHistory} from './shared-payment-reconciliation.mjs';
const owner={role:'owner',id:'owner-a'},m=60000,pickup=1000*m,now=pickup-120*m;
function fixture(t,env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_SHARED_LEDGER_ENABLED:'true'}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage},env);
 const command=(id,action,expectedRevision,input={},at=now)=>c.execute({id,action,expectedRevision,input,commandId:id+'-'+action},at);
 const standard=(id='s',fare=3500)=>command(id,'standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:0,fareCents:fare,paymentMethod:'cash'});
 const excursion=(id='e')=>{
  assert.equal(command(id,'request',0,{pickupMs:pickup,durationMinutes:120,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}).ok,true);
  return command(id,'approve',1,{repositionMinutes:0,bufferMinutes:0});
 };
 const terms=(id='s',amount=1000,rev=1,at=now)=>c.configureStandardReservation({bookingId:id,commandId:'terms-'+id+'-'+rev,expectedRevision:rev,reservationRequiredCents:amount,actor:owner},at);
 const receipt=(over={},at=now+m)=>c.recordSharedReservation({bookingId:'s',commandId:'receipt-1',expectedRevision:2,method:'cash',reference:'cash-1',amountCents:400,confirmedReceived:true,actor:owner,...over},at);
 const h=(id='s',at=now+m)=>c.readUnifiedPaymentHistory(id,at);
 return {db,c,command,standard,excursion,terms,receipt,h};
}
test('optional standard deposit, mixed partial payments, and independent tip',t=>{
 const f=fixture(t);assert.ok(f.standard().ok);assert.equal(f.h().collectibleCents,0);
 assert.throws(()=>f.terms('s',3501),/unavailable/);assert.equal(f.terms().revision,2);
 assert.equal(f.h().collectibleCents,1000);
 assert.throws(()=>f.receipt({confirmedReceived:false}),/Confirmed manual/);
 assert.throws(()=>f.receipt({actor:{role:'rider',id:'x'}}),/owner/);
 const a=f.receipt();assert.equal(a.balanceCents,3100);assert.deepEqual(f.receipt(),a);
 assert.equal(f.h().collectibleCents,600);
 assert.equal(f.command('s','standard_start',3,{},pickup).ok,false);
 assert.throws(()=>f.terms('s',0,3),/unavailable/);
 assert.throws(()=>f.receipt({commandId:'dup',expectedRevision:3,method:'venmo'}),/already recorded/);
 const b=f.receipt({commandId:'receipt-2',expectedRevision:3,method:'venmo',reference:'venmo-1',amountCents:600});
 assert.equal(b.reservationOutstandingCents,0);assert.equal(f.h().collectibleCents,0);
 assert.ok(f.command('s','standard_start',4,{},pickup).ok);assert.ok(f.command('s','standard_finish',5,{},pickup+20*m).ok);
 const p=f.c.recordSharedBalance({bookingId:'s',commandId:'balance',expectedRevision:6,method:'cash_app',reference:'cash-app-1',amountCents:2500,actor:owner},pickup+21*m);
 assert.equal(p.booking.paymentStatus,'paid');
 const tip=f.c.recordSharedTip({bookingId:'s',commandId:'tip',expectedRevision:7,method:'cash',reference:'tip-1',amountCents:500,confirmedReceived:true,actor:owner},pickup+22*m);
 assert.equal(tip.tipCents,500);assert.equal(tip.balanceCents,0);
 const h=f.h('s',pickup+23*m);assert.equal(h.summary.grossCollectedCents,4000);assert.equal(h.summary.farePaidCents,3500);assert.equal(h.summary.tipCents,500);
});
test('full standard prepayment finishes paid; partial cancellation is refundable without forfeiture',t=>{
 const f=fixture(t);assert.ok(f.standard().ok);f.terms('s',3500);f.receipt({amountCents:3500});
 assert.ok(f.command('s','standard_start',3,{},pickup).ok);
 const done=f.command('s','standard_finish',4,{},pickup+20*m);assert.equal(done.booking.paymentStatus,'paid');assert.equal(f.h('s',pickup+21*m).collectibleCents,0);
});
test('standard cancellation preserves partial receipt and creates full refund obligation',t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();
 const cancel=f.command('s','standard_cancel',3,{},now+2*m);assert.equal(cancel.booking.refundDueCents,400);assert.equal(cancel.booking.refundStatus,'pending');assert.equal(f.h().collectibleCents,0);assert.equal(f.h().reviewRequired,true);
});
test('excursion confirms exactly at cumulative 6000 after alternate tender approved',t=>{
 const f=fixture(t);assert.ok(f.excursion().ok);
 const a=f.receipt({bookingId:'e',amountCents:2000});assert.equal(a.booking.status,'awaiting_payment');assert.equal(a.reservationOutstandingCents,4000);
 const b={bookingId:'e',commandId:'receipt-2',reference:'alternate-1',expectedRevision:3,method:'venmo',amountCents:4000};
 assert.throws(()=>f.receipt(b),/alternate/);
 assert.throws(()=>f.receipt({...b,amountCents:4001,alternateApproved:true,establishedCustomer:true,goodPaymentStanding:true}),/unavailable/);
 const done=f.receipt({...b,alternateApproved:true,establishedCustomer:true,goodPaymentStanding:true});
 assert.equal(done.booking.status,'confirmed');assert.equal(done.booking.paidCents,6000);assert.equal(f.db.prepare('SELECT state FROM reservations WHERE id=?').get('e').state,'confirmed');
 assert.ok(f.command('e','start',4,{driverPresentMs:pickup},pickup).ok);
 assert.ok(f.command('e','finish',5,{},pickup+120*m).ok);
 assert.equal(f.h('e',pickup+121*m).collectibleCents,6000);
});
test('expired or cancelled incomplete excursion deposits never become collectible and remain refundable',t=>{
 const f=fixture(t);const a=f.excursion();f.receipt({bookingId:'e',amountCents:2000});
 const expired=a.booking.holdExpiresMs;
 assert.equal(f.h('e',expired).reviewRequired,true);assert.equal(f.h('e',expired).collectibleCents,0);
 assert.throws(()=>f.receipt({bookingId:'e',commandId:'new',expectedRevision:3,reference:'new',amountCents:4000},expired),/unavailable/);
 const result=f.command('e','expire',3,{},expired);assert.equal(result.booking.refundDueCents,2000);assert.equal(f.h('e',expired).terminal,true);
});
test('partial excursion rider cancellation returns full partial deposit',t=>{
 const f=fixture(t);f.excursion();f.receipt({bookingId:'e',amountCents:2000});
 const x=f.command('e','cancel',3,{reason:'rider'},now+2*m);assert.equal(x.booking.refundDueCents,2000);assert.equal(f.h('e').collectibleCents,0);
});
test('receipt and dispatch lock transition roll back together on projection failure',t=>{
 const f=fixture(t);f.excursion();
 f.db.exec("CREATE TRIGGER blocked BEFORE UPDATE ON booking_projection BEGIN SELECT RAISE(ABORT,'injected'); END");
 assert.throws(()=>f.receipt({bookingId:'e',amountCents:6000}),/injected/);
 assert.equal(f.h('e').summary.reservationPaidCents,0);assert.equal(f.db.prepare('SELECT state FROM reservations WHERE id=?').get('e').state,'hold');
 f.db.exec('DROP TRIGGER blocked');assert.equal(f.receipt({bookingId:'e',amountCents:6000}).booking.status,'confirmed');
});
test('production gate refuses every shared reservation and tip writer',t=>{
 const f=fixture(t,{EXCURSION_ENVIRONMENT:'production',EXCURSION_SHARED_LEDGER_ENABLED:'true'});
 assert.throws(()=>f.terms(),/disabled/);assert.throws(()=>f.receipt(),/disabled/);
 assert.throws(()=>f.c.recordSharedTip({bookingId:'s',commandId:'tip',expectedRevision:1,method:'cash',reference:'tip',amountCents:100,confirmedReceived:true,actor:owner},now),/disabled/);
});
test('received full deposit stays recorded and refundable when the dispatch lock cannot confirm',t=>{
 const f=fixture(t);f.excursion();
 f.db.prepare("INSERT INTO reservations VALUES (?,?,?,'confirmed',NULL,0)").run('conflicting',pickup,pickup+120*m);
 const result=f.receipt({bookingId:'e',amountCents:6000});
 assert.equal(result.booking.status,'cancelled');assert.equal(result.booking.refundDueCents,6000);assert.equal(f.h('e').summary.farePaidCents,6000);assert.equal(f.h('e').collectibleCents,0);
 assert.equal(f.db.prepare('SELECT state FROM reservations WHERE id=?').get('conflicting').state,'confirmed');
});
