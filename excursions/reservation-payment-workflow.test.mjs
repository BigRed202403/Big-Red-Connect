import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ReservationPaymentAttempts} from './reservation-payment-attempt.mjs';
import {createReservationPaymentWorkflow} from './reservation-payment-workflow.mjs';
import {CONSENT_VERSION} from './payment-consent.mjs';
const input={bookingId:'a',riderId:'r',sourceToken:'fake-token',consentVersion:CONSENT_VERSION,explicitConsent:true};
function fixture(t,patch={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const attempts=new ReservationPaymentAttempts(storage),calls=[];
 const services={attempts,now:()=>100,
 beginEligible:async q=>{calls.push('begin');assert.equal(q.riderId,'r');attempts.begin({...q,attemptId:'attempt'});return {...q,attemptId:'attempt',customerId:'customer',cardCreationKey:'card-key',acceptedMs:100}},
 square:{createCard:async q=>{calls.push('card');assert.equal(q.sourceToken,'fake-token');return {id:'card',customerId:'customer'}}},
 recordConsent:async q=>{calls.push('consent');assert.equal(q.cardId,'card');return {id:'consent'}},
 payments:{charge:async q=>{calls.push('charge');assert.deepEqual(q,{bookingId:'a',purpose:'reservation'});return {state:'verified',reference:'payment',intent:{bookingId:'a',purpose:'reservation',amountCents:6000,customerId:'customer',cardId:'card',consentId:'consent'}}}},
 finalize:async q=>{calls.push('finalize');assert.deepEqual(q,{bookingId:'a',attemptId:'attempt',paymentReference:'payment'});return {confirmed:true}},...patch};
 return {submit:createReservationPaymentWorkflow(services),attempts,calls,storage,services};
}
test('successful payment workflow records every stage and confirms only after finalization',async t=>{
 const f=fixture(t);assert.deepEqual(await f.submit(input),{confirmed:true});
 assert.deepEqual(f.calls,['begin','card','consent','charge','finalize']);
 const row=f.attempts.get('a');assert.equal(row.state,'confirmed');assert.equal(row.payment_ref,'payment');assert.ok(!JSON.stringify(row).includes('fake-token'));
});
test('duplicate reservation submission cannot create a second card or payment',async t=>{
 const f=fixture(t);await f.submit(input);
 await assert.rejects(f.submit(input),/reconcile first/);
 assert.equal(f.calls.filter(x=>x==='card').length,1);assert.equal(f.calls.filter(x=>x==='charge').length,1);
});
test('card creation interruption survives restart and blocks blind replay',async t=>{
 const f=fixture(t,{square:{createCard:async()=>{throw Error('network lost')}}});
 await assert.rejects(f.submit(input),/network lost/);
 const restarted=new ReservationPaymentAttempts(f.storage);
 assert.equal(restarted.get('a').state,'started');
 assert.throws(()=>restarted.begin({bookingId:'a',riderId:'r',attemptId:'new'}),/reconcile first/);
 assert.deepEqual(f.calls,['begin']);
});
test('payment interruption preserves card and consent but never confirms',async t=>{
 const f=fixture(t,{payments:{charge:async()=>{throw Error('payment uncertain')}}});
 await assert.rejects(f.submit(input),/payment uncertain/);
 const row=f.attempts.get('a');assert.equal(row.state,'consent_recorded');assert.equal(row.card_id,'card');assert.equal(row.consent_id,'consent');assert.equal(row.payment_ref,null);assert.ok(!f.calls.includes('finalize'));
});
test('verified charge with unavailable reservation remains pending rather than confirmed',async t=>{
 const f=fixture(t,{finalize:async()=>({confirmed:false})});
 assert.deepEqual(await f.submit(input),{confirmed:false});
 assert.equal(f.attempts.get('a').state,'payment_verified');assert.equal(f.attempts.get('a').payment_ref,'payment');
});
test('missing explicit consent and mismatched card identity cannot proceed',async t=>{
 const f=fixture(t,{square:{createCard:async()=>({id:'card',customerId:'other'})}});
 await assert.rejects(f.submit({...input,explicitConsent:false}),/consent required/);assert.equal(f.attempts.get('a'),null);
 await assert.rejects(f.submit(input),/Card not verified/);assert.equal(f.attempts.get('a').state,'started');assert.ok(!f.calls.includes('consent'));
});
test('attempt journal rejects invalid stage transitions and wrong attempt IDs',t=>{
 const f=fixture(t);f.attempts.begin({bookingId:'a',riderId:'r',attemptId:'attempt'});
 assert.throws(()=>f.attempts.advance({bookingId:'a',attemptId:'attempt',from:'started',to:'confirmed'}));
 assert.throws(()=>f.attempts.advance({bookingId:'a',attemptId:'wrong',from:'started',to:'card_verified',value:'card'}));
 assert.equal(f.attempts.get('a').state,'started');
});
