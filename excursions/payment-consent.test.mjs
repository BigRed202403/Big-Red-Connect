import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PaymentConsent,CONSENT_VERSION,CONSENT_TEXT} from './payment-consent.mjs';
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 return {sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
}
const input={id:'consent1',bookingId:'a',riderId:'r',customerId:'c',cardId:'card',version:CONSENT_VERSION,acceptedMs:100,explicitConsent:true,cardVerified:true};
const query={id:input.id,bookingId:input.bookingId,riderId:input.riderId,customerId:input.customerId,cardId:input.cardId,purpose:'reservation',nowMs:101};
test('consent persists exact terms and permits only matching booking identity',t=>{
 const storage=fixture(t),ledger=new PaymentConsent(storage);
 const row=ledger.record(input);assert.equal(row.terms,CONSENT_TEXT);
 const restarted=new PaymentConsent(storage);
 assert.equal(restarted.permits(query),true);
 assert.equal(restarted.permits({...query,purpose:'balance'}),true);
 for(const patch of [{bookingId:'b'},{riderId:'other'},{customerId:'other'},{cardId:'other'},{purpose:'unrelated'},{nowMs:99}])assert.equal(restarted.permits({...query,...patch}),false);
});
test('missing explicit consent, obsolete terms or unverified card are rejected',t=>{
 const ledger=new PaymentConsent(fixture(t));
 for(const patch of [{explicitConsent:false},{cardVerified:false},{version:'old'},{acceptedMs:-1}])assert.throws(()=>ledger.record({...input,...patch}));
 assert.equal(ledger.get(input.id),null);
});
test('revocation is restricted to owner and prevents subsequent authorization',t=>{
 const ledger=new PaymentConsent(fixture(t));ledger.record(input);
 assert.throws(()=>ledger.revoke({id:input.id,riderId:'other',nowMs:200}));
 assert.equal(ledger.revoke({id:input.id,riderId:input.riderId,nowMs:200}).revoked_ms,200);
 assert.equal(ledger.permits({...query,nowMs:201}),false);
 assert.throws(()=>ledger.record(input));
});
test('consent identifiers cannot be repurposed for another booking or card',t=>{
 const ledger=new PaymentConsent(fixture(t));ledger.record(input);
 assert.equal(ledger.record(input).accepted_ms,100);
 for(const patch of [{bookingId:'b'},{cardId:'different'},{riderId:'other'}])assert.throws(()=>ledger.record({...input,...patch}));
});
