import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {readDriverPayment,readRiderPayment} from './financial-reconciliation.mjs';
import {readCoordinatorPaymentHistory} from './coordinator-payment-history.mjs';
const now=Date.parse('2026-12-28T06:00:00Z'),minute=60000,actor={role:'owner',id:'owner@example.test'};
const sponsor={accountId:'fixture-venue',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:2050};
function fixture(t,enabled=true){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_VENUE_BILLING_ENABLED:enabled?'true':'false',EXCURSION_VENUE_ACCOUNTS:JSON.stringify({'fixture-venue':{active:true,customerId:'synthetic'}})};
 const c=new BookingCoordinator({storage},env),id='fixture-ride',booking={id,type:'ASAP',source:'MANUAL',status:'REQUESTED',createdAt:new Date(now).toISOString(),updatedAt:new Date(now).toISOString(),rider:{riderId:null,name:'Synthetic rider',phone:'4055550100'},pricing:{estimate:20.5},metrics:{minutes:20},metadata:{verifiedPositioningMinutes:10}};
 assert.equal(c.createManualStandard(actor,null,'a'.repeat(64),booking).status,'requested');
 const transition=(status,rev,at,more={},a=actor)=>c.transitionDriverStandard(a,{id,status,expectedRevision:rev,commandId:'transition-'+rev,...more},at);
 const window={startMs:now+minute,endMs:now+90*minute,bufferMs:5*minute};
 return {c,db,id,transition,window,env};
}
test('sponsored ride is owner-approved, completed atomically, never rider collectible',async t=>{
 const {c,db,id,transition,window}=fixture(t);
 const counts=()=>db.prepare('SELECT count(*) n FROM venue_receivables').get().n;
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor})).status,'updated');
 assert.equal(counts(),0);assert.equal((await transition('COMPLETED',2,now+20*minute)).status,'conflict');
 assert.equal((await transition('PICKED_UP',2,now+10*minute)).status,'updated');assert.equal(counts(),0);
 assert.equal((await transition('COMPLETED',3,now+30*minute,{}, {role:'driver',id:'driver'})).status,'conflict');
 db.exec("CREATE TRIGGER fail_venue BEFORE INSERT ON venue_receivables BEGIN SELECT RAISE(ABORT,'injected'); END");
 await assert.rejects(transition('COMPLETED',3,now+30*minute));
 assert.equal(c.readDriverStandard(actor,id).booking.status,'PICKED_UP');assert.equal(counts(),0);
 db.exec('DROP TRIGGER fail_venue');
 const done=await transition('COMPLETED',3,now+30*minute);assert.equal(done.status,'updated');
 assert.deepEqual(await transition('COMPLETED',3,now+30*minute),done);assert.equal(counts(),1);
 const row=JSON.parse(db.prepare('SELECT record FROM venue_receivables').get().record);
 assert.equal(row.fareCents,2050);assert.equal(row.serviceDate,'2026-12-28');
 const b=JSON.parse(db.prepare('SELECT record FROM booking_state WHERE id=?').get(id).record);
 assert.equal(b.paymentStatus,'venue_balance_due');assert.equal(b.paymentMethod,undefined);assert.equal(b.paidCents,0);
 assert.equal(readCoordinatorPaymentHistory(c.sql,id,now+30*minute).collectibleCents,0);
 assert.equal(readDriverPayment(c.sql,id).status,'venue_balance_due');assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,2050);
 const rider=readRiderPayment(c.sql,id);assert.equal(rider.balanceDueCents,0);assert.equal(rider.receiptAvailable,false);assert.equal(JSON.stringify(rider).includes('fixture-venue'),false);
 assert.equal(db.prepare('SELECT count(*) n FROM payment_references').get().n,0);
});
test('gate, nonowner, unresolved sponsor and ordinary tender keep fail-closed',async t=>{
 const disabled=fixture(t,false);assert.equal((await disabled.transition('ACCEPTED',1,now,{window:disabled.window,sponsor})).status,'conflict');
 const {transition,window,db}=fixture(t);
 for(const s of [{...sponsor,requesterVerified:false},{...sponsor,accountId:'unknown'},{...sponsor,reviewedFareCents:1}])assert.equal((await transition('ACCEPTED',1,now,{window,sponsor:s})).status,'conflict');
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor,paymentMethod:'cash'})).status,'conflict');
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor},{role:'driver',id:'driver'})).status,'conflict');
 assert.equal((await transition('ACCEPTED',1,now,{window,paymentMethod:'cash'})).status,'updated');
 assert.equal(db.prepare('SELECT count(*) n FROM venue_payer_approvals').get().n,0);
});
test('cancellation never bills, and past accepted ride cannot silently change payer',async t=>{
 const {transition,window,c,db,id}=fixture(t);
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor})).status,'updated');
 assert.equal((await transition('ACCEPTED',2,now,{window,sponsor})).status,'conflict');
 assert.equal((await transition('CANCELLED',2,now+minute)).status,'updated');
 assert.equal(db.prepare('SELECT count(*) n FROM venue_receivables').get().n,0);
 assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,0);
});
