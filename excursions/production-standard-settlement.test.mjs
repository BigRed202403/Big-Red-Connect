import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {standardFareTerms,readStandardSettlement,settleStandardReceived,createProductionStandardSettlementHost} from './production-standard-settlement.mjs';
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_STANDARD_BOOKINGS_READY:'true',EXCURSION_SHARED_DISPATCH_READY:'true',EXCURSION_LEGACY_BOOKINGS_FENCED:'true',EXCURSION_ADMIN_ENABLED:'true'};
const owner={role:'owner',id:'owner@example.test'},origin='https://example.test',now=1000000;
function fixture(t,paymentPreference='cash'){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const lock=new BookingCoordinator({storage},env),id='ride-test';
 const booking={id,rider:{riderId:'rider-a'},type:'RESERVATION',status:'REQUESTED',pricing:{estimate:21.25},metadata:{paymentPreference}};
 assert.equal(lock.createOwnedStandard('rider-a','request','a'.repeat(64),booking).status,'requested');
 const accept=()=>lock.transitionDriverStandard(owner,{id,status:'ACCEPTED',expectedRevision:1,commandId:'accept',window:{startMs:now+60000,endMs:now+180000,bufferMs:0}},now);
 const finish=()=>lock.transitionDriverStandard(owner,{id,status:'COMPLETED',expectedRevision:2,commandId:'finish'},now+180000);
 return {db,lock,id,booking,accept,finish};
}
test('production acceptance records authoritative fare and payment preference; rejects unreviewed manual method',()=>{
 assert.deepEqual(standardFareTerms({pricing:{estimate:21.25},metadata:{paymentPreference:'card'}}),{fareCents:2125,paymentMethod:'square'});
 assert.throws(()=>standardFareTerms({pricing:{estimate:21.25},metadata:{}}));
 assert.throws(()=>standardFareTerms({pricing:{estimate:21.25},metadata:{paymentPreference:'cash'}},'square'));
 assert.deepEqual(standardFareTerms({pricing:{estimate:21.25},metadata:{}},'venmo'),{fareCents:2125,paymentMethod:'venmo'});
});
test('standard cash settlement uses canonical fare and is idempotent; rider cannot settle',async t=>{
 const {db,lock,id,accept,finish}=fixture(t);
 assert.equal((await accept()).status,'updated');assert.equal((await finish()).status,'updated');
 const view=readStandardSettlement(lock,owner,id);assert.equal(view.finalFareCents,2125);assert.equal(view.status,'balance_due');
 const c={id,expectedRevision:view.revision,action:'record_received',confirmedReceived:true};
 assert.deepEqual(await settleStandardReceived(lock,{role:'rider',id:'rider-a'},c,now),{status:'conflict'});
 assert.deepEqual(await settleStandardReceived(lock,owner,{...c,expectedRevision:1},now),{status:'conflict'});
 assert.deepEqual(await settleStandardReceived(lock,owner,{...c,confirmedReceived:false},now),{status:'conflict'});
 const result=await settleStandardReceived(lock,owner,c,now);assert.equal(result.status,'paid');
 assert.deepEqual(await settleStandardReceived(lock,owner,c,now),result);
 assert.equal(db.prepare('SELECT count(*) n FROM standard_payment_settlements').get().n,1);
 assert.equal(readStandardSettlement(lock,owner,id).recordedReceiptsCents,2125);
 assert.equal(readStandardSettlement(lock,{role:'rider',id:'rider-a'},id),null);
});
test('a card ride cannot be declared paid without independently verified intent',async t=>{
 const {lock,id,accept,finish}=fixture(t,'card');await accept();await finish();
 const v=readStandardSettlement(lock,owner,id);
 assert.equal(v.paymentMethod,'square');
 for(const action of ['record_received','verify_square'])assert.deepEqual(await settleStandardReceived(lock,owner,{id,expectedRevision:v.revision,action,confirmedReceived:true},now),{status:'conflict'});
});
test('owner HTTP boundary rejects cross-site, disabled, forged actor, price, and reference',async t=>{
 const {lock,id,accept,finish}=fixture(t);await accept();await finish();
 const host=createProductionStandardSettlementHost({origin,authenticate:async r=>r.headers.get('X-Test-Auth')==='valid'?owner:null,coordinator:{readStandardSettlement:(a,i)=>readStandardSettlement(lock,a,i),settleStandardReceived:(a,c)=>settleStandardReceived(lock,a,c,now)}});
 const read=origin+'/secure-admin/driver/payment?id='+id,write=origin+'/secure-admin/driver/settlement';
 const req=(url,b,headers={})=>new Request(url,{method:b?'POST':'GET',headers:{'X-Test-Auth':'valid',Origin:origin,'Content-Type':'application/json',...headers},...(b?{body:JSON.stringify(b)}:{})});
 assert.equal((await host(req(read),{...env,EXCURSION_STANDARD_SETTLEMENT_ENABLED:'false'})).status,404);
 assert.equal((await host(req(read,undefined,{'X-Test-Auth':'invalid'}),env)).status,401);
 const view=await (await host(req(read),env)).json();
 const c={id,expectedRevision:view.revision,action:'record_received',confirmedReceived:true};
 assert.equal((await host(req(write,c,{Origin:'https://other.test'}),env)).status,404);
 for(const extra of [{amountCents:1},{reference:'fake'},{actor:owner}])assert.equal((await host(req(write,{...c,...extra}),env)).status,400);
 assert.equal((await host(req(write,c),env)).status,200);
});
