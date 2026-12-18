import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PaymentIntents} from './payment-intents.mjs';
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 return storage;
}
const intent={bookingId:'a',purpose:'reservation',cardId:'card',customerId:'customer',amountCents:6000,bookingReference:'a',consentId:'consent',authorized:true,idempotencyKey:'stable-a-reservation'};
const payment={method:'square',verified:true,amountCents:6000,reference:'p1'};
test('one immutable intent per booking and purpose survives coordinator reconstruction',t=>{
 const storage=fixture(t),ledger=new PaymentIntents(storage);
 assert.equal(ledger.prepare(intent).state,'prepared');
 const restarted=new PaymentIntents(storage);
 assert.deepEqual(restarted.prepare(intent),ledger.get('a','reservation'));
 assert.throws(()=>restarted.prepare({...intent,idempotencyKey:'new-key'}),/reconciled/);
});
test('uncertain submitted payment cannot be submitted again blindly',t=>{
 const storage=fixture(t),ledger=new PaymentIntents(storage);
 ledger.prepare(intent);assert.deepEqual(ledger.markSubmitted('a','reservation'),intent);
 const restarted=new PaymentIntents(storage);
 assert.throws(()=>restarted.markSubmitted('a','reservation'),/reconcile/);
 assert.equal(restarted.get('a','reservation').state,'submitted');
 assert.equal(restarted.markVerified('a','reservation',payment).state,'verified');
 assert.throws(()=>restarted.markSubmitted('a','reservation'));
});
test('payment verification checks amount and prevents reuse of payment references',t=>{
 const ledger=new PaymentIntents(fixture(t));
 ledger.prepare(intent);ledger.markSubmitted('a','reservation');
 assert.throws(()=>ledger.markVerified('a','reservation',{...payment,amountCents:1}));
 ledger.markVerified('a','reservation',payment);
 assert.throws(()=>ledger.markVerified('a','reservation',{...payment,reference:'p2'}));
 ledger.prepare({...intent,bookingId:'b',bookingReference:'b',idempotencyKey:'stable-b-reservation'});
 ledger.markSubmitted('b','reservation');
 assert.throws(()=>ledger.markVerified('b','reservation',payment));
 assert.equal(ledger.get('b','reservation').state,'submitted');
});
test('invalid authorization and incorrect reservation amount are rejected',t=>{
 const ledger=new PaymentIntents(fixture(t));
 for(const patch of [{authorized:false},{consentId:''},{amountCents:5999}])assert.throws(()=>ledger.prepare({...intent,...patch}));
 assert.equal(ledger.get('a','reservation'),null);
});
