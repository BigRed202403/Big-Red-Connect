import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
function fixture(){
 const db=new DatabaseSync(':memory:');
 const storage={sql:{exec(q,...args){
  const statement=db.prepare(q);
  if(/^\s*SELECT/i.test(q)){const rows=statement.all(...args);return Object.assign(rows,{toArray:()=>rows})}
  statement.run(...args);return [];
 }},transactionSync(fn){db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage});
 const seed=(id,method='cash')=>{const b={id,kind:'standard',status:'completed',paymentMethod:method,fareCents:3500,finalFare:{totalCents:3500,surchargeCents:0},paymentStatus:'awaiting_payment',paidCents:0};db.prepare('INSERT INTO booking_state VALUES (?,?,?)').run(id,1,JSON.stringify(b))};
 const manual=(id,reference)=>c.recordStandardTender({bookingId:id,reference,method:'cash',amountCents:3500,confirmedBy:'owner',expectedRevision:1},100);
 const shared=(id,reference,method='venmo')=>c.sharedPayments.record({bookingId:id,commandId:'cmd-'+id,expectedRevision:0,terms:{fareCents:3500},receipt:{reference,method,purpose:'fare',amountCents:3500,verified:true},actorId:'owner',nowMs:100});
 const prepare=(id)=>{c.paymentIntents.prepare({bookingId:id,purpose:'balance',cardId:'card',customerId:'customer',amountCents:3500,bookingReference:id,consentId:'consent',authorized:true,idempotencyKey:id});c.paymentIntents.markSubmitted(id,'balance')};
 const verify=(id,reference)=>c.paymentIntents.markVerified(id,'balance',{reference,method:'square',amountCents:3500,verified:true});
 return {db,c,seed,manual,shared,prepare,verify};
}
test('coordinator SQL rejects legacy/shared reuse in both directions and across methods',()=>{
 const {db,seed,manual,shared}=fixture();seed('legacy');seed('another');
 manual('legacy','receipt-a');assert.throws(()=>shared('shared','receipt-a'),/reconciliation/);
 shared('shared','receipt-b');assert.throws(()=>manual('another','receipt-b'),/reconciliation/);
 assert.throws(()=>shared('other','receipt-b','cash'),/already recorded/);
 assert.equal(db.prepare('SELECT revision FROM booking_state WHERE id=?').get('another').revision,1);
 assert.equal(manual('legacy','receipt-a').revision,2);
});
test('provider verification rejects preclaimed references and permits exact verified replay after settlement',()=>{
 const {c,seed,shared,prepare,verify}=fixture();seed('square-ride','square');prepare('square-ride');
 shared('other','claimed');
 assert.throws(()=>verify('square-ride','claimed'),/reconciliation/);
 assert.equal(c.paymentIntents.get('square-ride','balance').state,'submitted');
 verify('square-ride','legitimate');const settle=()=>c.finalizeStandardSquare({bookingId:'square-ride',paymentReference:'legitimate',expectedRevision:1},100);
 assert.equal(settle().revision,2);assert.equal(verify('square-ride','legitimate').state,'verified');assert.equal(settle().revision,2);
 assert.throws(()=>shared('yet-another','legitimate'),/reconciliation/);
});
test('legacy settlement receipt, reference, booking and projection roll back together',()=>{
 const {db,seed,manual}=fixture();seed('legacy');
 db.exec("CREATE TRIGGER block_projection BEFORE INSERT ON booking_projection BEGIN SELECT RAISE(ABORT,'injected failure'); END");
 assert.throws(()=>manual('legacy','new-ref'),/injected failure/);
 for(const name of ['payment_references','standard_payment_settlements','booking_projection'])assert.equal(db.prepare('SELECT count(*) AS count FROM '+name).get().count,0);
 assert.equal(db.prepare('SELECT revision FROM booking_state WHERE id=?').get('legacy').revision,1);
 db.exec('DROP TRIGGER block_projection');assert.equal(manual('legacy','new-ref').revision,2);
});
