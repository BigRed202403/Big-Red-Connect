import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {sharedPaymentView} from './shared-payment-view.mjs';
import {reconcilePaymentHistory} from './shared-payment-reconciliation.mjs';
const owner={role:'owner',id:'owner-a'},m=60000,pickup=1000*m,now=pickup-120*m;
function fixture(t,env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_SHARED_LEDGER_ENABLED:'true'}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage},env);
 const command=(id,action,expectedRevision,input={},at=now)=>c.execute({id,action,expectedRevision,input,commandId:id+'-'+action},at);
 const standard=(id='standard')=>{
  assert.equal(command(id,'standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:0,fareCents:3500,paymentMethod:'cash'}).ok,true);
  assert.equal(command(id,'standard_start',1,{},pickup).ok,true);
  assert.equal(command(id,'standard_finish',2,{},pickup+20*m).ok,true);
 };
 const excursion=(id='excursion',late=false)=>{
  assert.equal(command(id,'request',0,{pickupMs:pickup,durationMinutes:120,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}).ok,true);
  assert.equal(command(id,'approve',1,{repositionMinutes:0,bufferMinutes:0}).ok,true);
  const a=c.paymentAttempts,attemptId='attempt-'+id;
  a.begin({bookingId:id,riderId:'r',attemptId});
  a.advance({bookingId:id,attemptId,from:'started',to:'card_verified',value:'card'});
  a.advance({bookingId:id,attemptId,from:'card_verified',to:'consent_recorded',value:'consent'});
  prepare(id,'reservation',6000);
  c.paymentIntents.markSubmitted(id,'reservation');
  c.paymentIntents.markVerified(id,'reservation',{reference:id+'-deposit',amountCents:6000,verified:true,method:'square'});
  a.advance({bookingId:id,attemptId,from:'consent_recorded',to:'payment_verified',value:id+'-deposit'});
  assert.equal(c.finalizeReservationPayment({bookingId:id,attemptId,paymentReference:id+'-deposit'},late?pickup:now+m).confirmed,!late);
  if(!late){
   assert.equal(command(id,'start',3,{driverPresentMs:pickup},pickup).ok,true);
   assert.equal(command(id,'finish',4,{},pickup+120*m).ok,true);
  }
 };
 const prepare=(id,purpose,amountCents)=>c.paymentIntents.prepare({bookingId:id,purpose,amountCents,cardId:'card',customerId:'customer',bookingReference:id,consentId:'consent',authorized:true,idempotencyKey:id+'-'+purpose});
 const record=(overrides={})=>c.recordSharedBalance({bookingId:'standard',commandId:'payment-one',expectedRevision:3,method:'cash',reference:'cash-receipt',amountCents:1000,actor:owner,...overrides},pickup+121*m);
 const history=id=>c.readUnifiedPaymentHistory(id,pickup+121*m);
 return {db,c,command,standard,excursion,prepare,record,history};
}
test('atomic mixed tender updates actual booking revision, receipt and projection; stale and duplicate commands fail closed',t=>{
 const f=fixture(t);f.standard();assert.equal(f.history('standard').collectibleCents,3500);
 const first=f.record();assert.equal(first.revision,4);assert.equal(first.balanceCents,2500);assert.deepEqual(f.record(),first);
 assert.throws(()=>f.record({commandId:'different'}),/stale/);
 assert.throws(()=>f.record({amountCents:1100}),/Command conflict/);
 assert.throws(()=>f.record({commandId:'different',expectedRevision:4,reference:'cash-receipt',method:'venmo'}),/already recorded/);
 const second=f.record({commandId:'two',expectedRevision:4,method:'venmo',reference:'venmo-receipt',amountCents:2500});
 assert.equal(second.booking.paymentStatus,'paid');assert.equal(second.revision,5);
 const history=f.history('standard');assert.equal(history.summary.farePaidCents,3500);assert.equal(history.collectibleCents,0);
 const projection=f.db.prepare('SELECT * FROM booking_projection WHERE id=?').get('standard');
 assert.equal(projection.revision,5);assert.equal(JSON.parse(projection.record).paidCents,3500);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM shared_payment_receipts').get().n,2);
});
test('shared receipt and booking command roll back if projection update fails',t=>{
 const f=fixture(t);f.standard();
 f.db.exec("CREATE TRIGGER blocked BEFORE UPDATE ON booking_projection BEGIN SELECT RAISE(ABORT,'injected'); END");
 assert.throws(()=>f.record(),/injected/);
 assert.equal(f.history('standard').revision,3);
 assert.equal(f.history('standard').summary.farePaidCents,0);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM shared_payment_receipts').get().n,0);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM shared_payment_revisions').get().n,0);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM booking_commands WHERE command_id=?').get('payment-one').n,0);
 f.db.exec('DROP TRIGGER blocked');assert.equal(f.record().revision,4);
});
test('verified legacy Square reservation reduces the shared collectible balance exactly once',t=>{
 const f=fixture(t);f.excursion();
 const initial=f.history('excursion');assert.equal(initial.summary.reservationPaidCents,6000);assert.equal(initial.collectibleCents,6000);
 const result=f.record({bookingId:'excursion',expectedRevision:5,method:'cash',amountCents:6000});
 assert.equal(result.booking.status,'completed');assert.equal(result.booking.finalFare.balanceCents,0);
 const h=f.history('excursion');assert.equal(h.summary.grossCollectedCents,12000);assert.equal(h.summary.balanceCents,0);assert.equal(h.legacyReceipts.length,1);assert.equal(h.receipts.length,1);
});
test('failed reservation and verified refund history cannot reopen collection',t=>{
 const f=fixture(t);f.excursion('late',true);
 let h=f.history('late');assert.equal(h.summary.grossCollectedCents,6000);assert.equal(h.collectibleCents,0);assert.equal(h.reviewRequired,true);
 f.db.exec("CREATE TABLE reservation_refunds (payment_id TEXT PRIMARY KEY, booking_id TEXT, refund_ref TEXT, state TEXT); INSERT INTO reservation_refunds VALUES ('late-deposit','late','refund-ref','COMPLETED')");
 assert.equal(f.c.completeQueuedRefund('late','late-deposit').ok,true);
 h=f.history('late');assert.equal(h.summary.refundedCents,6000);assert.equal(h.collectibleCents,0);assert.equal(h.terminal,true);assert.equal(h.summary.farePaidCents,0);
 assert.throws(()=>f.record({bookingId:'late',expectedRevision:h.revision}),/Balance unavailable/);
 f.db.exec('DELETE FROM reservation_refunds');assert.throws(()=>f.history('late'),/refund evidence/);
});
test('uncertain provider attempts and cancelled booking prevent collection; existing legacy payment channels are fenced after shared entry',t=>{
 const f=fixture(t);f.standard();f.prepare('standard','balance',3500);
 assert.equal(f.history('standard').collectibleCents,0);assert.throws(()=>f.record(),/Balance unavailable/);
 f.db.exec('DELETE FROM charge_intents');f.record();
 assert.throws(()=>f.prepare('standard','balance',2500),/Shared payment requires reconciliation/);
 assert.throws(()=>f.c.recordStandardTender({bookingId:'standard',reference:'old',method:'cash',amountCents:3500,confirmedBy:'owner',expectedRevision:4},pickup+130*m),/Settlement does not match/);
 // A cancelled obligation never becomes collectible, regardless of remaining arithmetic.
 assert.equal(f.command('cancelled','standard_reserve',0,{startMs:pickup+300*m,endMs:pickup+330*m,bufferMs:0,fareCents:3500,paymentMethod:'cash'}).ok,true);
 assert.equal(f.command('cancelled','standard_cancel',1,{},pickup+200*m).ok,true);
 assert.equal(f.history('cancelled').collectibleCents,0);
});
test('private staging writer rejects nonowner and production activation',t=>{
 const sandbox=fixture(t);sandbox.standard();assert.throws(()=>sandbox.record({actor:{id:'x',role:'rider'}}),/owner tender/);
 const prod=fixture(t,{EXCURSION_ENVIRONMENT:'production',EXCURSION_SHARED_LEDGER_ENABLED:'true'});
 assert.throws(()=>prod.record(),/disabled/);
});
test('reconciliation rejects a raw reference reused under a different tender method',()=>{
 const r={reference:'same',method:'cash',amountCents:100,purpose:'fare',verified:true};
 assert.throws(()=>reconcilePaymentHistory({terms:{fareCents:500},legacyReceipts:[r],receipts:[{...r,method:'venmo'}]}),/Conflicting receipt history/);
});
test('legacy standard settlement requires its authoritative raw reference claim',t=>{
 const f=fixture(t);f.standard();
 f.c.recordStandardTender({bookingId:'standard',reference:'legacy-cash',method:'cash',amountCents:3500,confirmedBy:owner.id,expectedRevision:3},pickup+25*m);
 const h=f.history('standard');assert.equal(h.summary.farePaidCents,3500);assert.equal(h.collectibleCents,0);assert.equal(h.legacyReceipts.length,1);
 f.db.exec('DELETE FROM payment_references');assert.throws(()=>f.history('standard'),/reference claim/);
});

test('owner pre-trip estimated fare after reservation is separate from collection limits',t=>{
 const f=fixture(t),id='planning';assert.equal(f.command(id,'request',0,{pickupMs:pickup,durationMinutes:120,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}).ok,true);
 assert.equal(f.command(id,'approve',1,{repositionMinutes:0,bufferMinutes:0}).ok,true);
 const ownerView=sharedPaymentView(f.c.sql,id,now,{owner:true,force:true});assert.equal(ownerView.estimatedAfterReservationCents,6000);assert.equal(ownerView.reservationDueCents,6000);assert.equal(ownerView.balanceDueCents,0);assert.equal(ownerView.collectibleCents,6000);
 const riderView=sharedPaymentView(f.c.sql,id,now,{force:true});assert.equal(Object.hasOwn(riderView,'estimatedAfterReservationCents'),false);
 const completed=fixture(t);completed.excursion('finished');const final=sharedPaymentView(completed.c.sql,'finished',pickup+121*m,{owner:true,force:true});assert.equal(final.estimatedAfterReservationCents,null);assert.equal(final.balanceDueCents,6000);
});
