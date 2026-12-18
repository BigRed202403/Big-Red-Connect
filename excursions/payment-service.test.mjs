import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PaymentIntents} from './payment-intents.mjs';
import {createPaymentService} from './payment-service.mjs';
const intent={bookingId:'a',purpose:'reservation',cardId:'card',customerId:'customer',amountCents:6000,bookingReference:'a',consentId:'consent',authorized:true,idempotencyKey:'stable-a-reservation'};
const payment={method:'square',verified:true,amountCents:6000,reference:'p1'};
const request={bookingId:'a',purpose:'reservation'};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 return storage;
}
test('verified payment is returned on retry without a second provider charge',async t=>{
 const storage=fixture(t);let calls=0;
 const square={chargeSavedCard:async i=>{calls++;assert.deepEqual(i,intent);return payment}};
 const make=()=>createPaymentService({ledger:new PaymentIntents(storage),square,resolveIntent:async()=>intent});
 assert.equal((await make().charge(request)).state,'verified');
 assert.equal((await make().charge(request)).reference,'p1');assert.equal(calls,1);
});
test('network failure retains submitted state and requires verified reconciliation',async t=>{
 const storage=fixture(t);let calls=0;
 const square={chargeSavedCard:async()=>{calls++;throw Error('connection lost')},readPayment:async(id,expected)=>{assert.equal(id,'p1');assert.deepEqual(expected,{customerId:'customer',amountCents:6000,bookingReference:'a'});return payment}};
 const make=()=>createPaymentService({ledger:new PaymentIntents(storage),square,resolveIntent:async()=>intent});
 await assert.rejects(make().charge(request),/connection lost/);
 await assert.rejects(make().charge(request),/reconcile first/);
 assert.equal(calls,1);assert.equal((await make().reconcile({...request,paymentId:'p1'})).state,'verified');
 assert.equal((await make().charge(request)).reference,'p1');assert.equal(calls,1);
});
test('unauthorized or mismatched resolver output never initiates charge',async t=>{
 const ledger=new PaymentIntents(fixture(t));
 for(const i of [null,{...intent,authorized:false},{...intent,bookingId:'b'},{...intent,purpose:'balance'}]){
  const service=createPaymentService({ledger,square:{chargeSavedCard:async()=>{throw Error('unexpected charge')}},resolveIntent:async()=>i});
  await assert.rejects(service.charge(request),/not authorized/);
 }
 assert.equal(ledger.get('a','reservation'),null);
});
