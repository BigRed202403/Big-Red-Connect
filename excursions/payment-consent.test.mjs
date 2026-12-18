import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PaymentConsent,CONSENT_VERSION,CONSENT_TEXT,STANDARD_CONSENT_VERSION,standardConsentText} from './payment-consent.mjs';
import {createIntentResolver} from './payment-authorization.mjs';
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

test('standard consent authorizes exact completed fare only',async t=>{
 const ledger=new PaymentConsent(fixture(t));
 const standard={...input,version:STANDARD_CONSENT_VERSION,amountCents:2000};
 assert.match(ledger.record(standard).terms,/\$20\.00 after completion/);
 assert.equal(standardConsentText(9007199254740991).includes('$90071992547409.91'),true);
 const q={...query,rideKind:'standard',purpose:'balance',amountCents:2000};
 assert.equal(ledger.permits(q),true);
 for(const patch of [{amountCents:2001},{amountCents:0},{purpose:'reservation'},{rideKind:'excursion'},{bookingId:'wrong'}])assert.equal(ledger.permits({...q,...patch}),false);
 assert.throws(()=>ledger.record({...standard,amountCents:2100}));
 const booking={id:'a',kind:'standard',status:'completed',paymentStatus:'awaiting_payment',paymentMethod:'square',paidCents:0,fareCents:2000,finalFare:{totalCents:2000,surchargeCents:0}};
 const resolve=b=>createIntentResolver({loadContext:async()=>({booking:b,riderId:'r',customerId:'c',cardId:'card',consentId:input.id,bookingReference:'a'}),consent:ledger,now:()=>101});
 const request={bookingId:'a',purpose:'balance'};
 assert.equal((await resolve(booking)(request)).amountCents,2000);
 for(const patch of [{status:'active'},{paymentMethod:'cash'},{paymentStatus:'paid'},{paidCents:2000},{fareCents:2100,finalFare:{totalCents:2100,surchargeCents:0}},{finalFare:{totalCents:2000,surchargeCents:1}}])assert.equal(await resolve({...booking,...patch})(request),null);
 assert.equal(await resolve(booking)({...request,purpose:'reservation'}),null);
 ledger.revoke({id:input.id,riderId:'r',nowMs:101});
 assert.equal(await resolve(booking)(request),null);
});
test('excursion authorization cannot be reused for a standard ride',t=>{
 const ledger=new PaymentConsent(fixture(t));ledger.record(input);
 assert.equal(ledger.permits({...query,rideKind:'standard',purpose:'balance',amountCents:2000}),false);
});
