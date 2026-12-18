import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {RefundService} from './refund-service.mjs';
const obligation={bookingId:'a',paymentId:'payment-a',amountCents:6000,authorized:true};
const completed={reference:'refund-a',paymentId:'payment-a',amountCents:6000,status:'COMPLETED',verified:true};
function fixture(t,patch={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const calls=[];
 const options={storage,loadObligation:async()=>obligation,square:{refundReservation:async input=>{calls.push(input);return completed},readRefund:async()=>completed},...patch};
 return {service:new RefundService(options),options,calls};
}
test('verified refund persists and duplicate request never resubmits',async t=>{
 const f=fixture(t);
 assert.equal((await f.service.submit('a')).state,'COMPLETED');
 assert.equal((await new RefundService(f.options).submit('a')).refund_ref,'refund-a');
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].amountCents,6000);assert.ok(f.calls[0].idempotencyKey.length<=45);
});
test('pending refund reconciles independently without resubmitting',async t=>{
 const f=fixture(t,{square:{refundReservation:async()=>({...completed,status:'PENDING',verified:false}),readRefund:async()=>completed}});
 assert.equal((await f.service.submit('a')).state,'PENDING');
 assert.equal((await new RefundService(f.options).reconcile('payment-a','refund-a')).state,'COMPLETED');
});
test('network interruption leaves durable submission and requires reconciliation',async t=>{
 let calls=0;
 const f=fixture(t,{square:{refundReservation:async()=>{calls++;throw Error('network lost')},readRefund:async()=>completed}});
 await assert.rejects(f.service.submit('a'),/network lost/);
 const restarted=new RefundService(f.options);
 assert.equal((await restarted.submit('a')).state,'submitted');assert.equal(calls,1);
 assert.equal((await restarted.reconcile('payment-a','refund-a')).state,'COMPLETED');
});
test('unapproved or mismatched refund obligation never reaches Square',async t=>{
 for(const patch of [{authorized:false},{bookingId:'b'},{amountCents:1},{paymentId:''}]){
  const f=fixture(t,{loadObligation:async()=>({...obligation,...patch})});
  await assert.rejects(f.service.submit('a'),/No authorized refund obligation/);assert.equal(f.calls.length,0);
 }
});
test('completed refund cannot regress or change identity',async t=>{
 const f=fixture(t);await f.service.submit('a');
 for(const patch of [{reference:'other'},{paymentId:'other'},{amountCents:1},{status:'PENDING',verified:false},{verified:false}])assert.throws(()=>f.service.record('payment-a',{...completed,...patch}));
 assert.equal(f.service.get('payment-a').state,'COMPLETED');
});
