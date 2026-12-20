import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {runStandardHostedPayment,createStandardHostedPaymentHost} from './production-standard-hosted-payment.mjs';
import {readRiderPayment} from './financial-reconciliation.mjs';
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED:'true',EXCURSION_STANDARD_BOOKINGS_READY:'true',EXCURSION_SHARED_DISPATCH_READY:'true',EXCURSION_LEGACY_BOOKINGS_FENCED:'true',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'true',EXCURSION_LIVE_PAYMENTS_READY:'true',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_OWNER_EMAIL:'owner@example.test'};
const rider={id:'rider-a',role:'rider'},owner={id:'owner@example.test',role:'owner'},id='standard-card',now=1000000;
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const lock=new BookingCoordinator({storage},env);
 const booking={id,rider:{riderId:rider.id},type:'RESERVATION',status:'REQUESTED',pricing:{estimate:23.75},metadata:{paymentPreference:'card'}};
 assert.equal(lock.createOwnedStandard(rider.id,'request','a'.repeat(64),booking).status,'requested');
 assert.equal((await lock.transitionDriverStandard(owner,{id,status:'ACCEPTED',expectedRevision:1,commandId:'accept',window:{startMs:now+60000,endMs:now+180000,bufferMs:0}},now)).status,'updated');
 const finish=()=>lock.transitionDriverStandard(owner,{id,status:'COMPLETED',expectedRevision:2,commandId:'finish'},now+180000);
 let at=now+180000,creates=0,inspects=0,recoveries=0,paid=false,failCreate=false,wrongAmount=false;
 const checkout={linkId:'link',orderId:'order',locationId:'loc',url:'https://square.link/u/test'};
 const squareFactory=({rideKind,purpose})=>{assert.equal(rideKind,'standard');assert.equal(purpose,'balance');return {createBalanceLink:async intent=>{creates++;assert.equal(intent.amountCents,2375);if(failCreate)throw Error('lost response');return checkout},recoverBalanceLink:async intent=>{recoveries++;assert.equal(intent.amountCents,2375);return checkout},inspectBalance:async intent=>{inspects++;return paid?{status:'paid',payment:{...checkout,reference:'payment',amountCents:wrongAmount?1:intent.amountCents,method:'square',verified:true}}:{status:'unpaid_or_pending'}}}};
 const run=(action,actor=rider,patch={})=>runStandardHostedPayment({env:{...env,...patch},coordinator:lock,actor,bookingId:id,action,now:()=>at,squareFactory});
 return {lock,db,finish,run,paid:()=>{paid=true},advance:()=>{at+=16000},fail:()=>{failCreate=true},wrong:()=>{wrongAmount=true},counts:()=>({creates,inspects,recoveries})};
}
test('standard hosted checkout restricts ownership, locks exact fare, reuses link and independently verifies receipt',async t=>{
 const f=await fixture(t);
 assert.equal((await f.run('open')).status,'unavailable');
 await f.finish();assert.equal((await f.run('open',{id:'rider-b',role:'rider'})).status,'unavailable');
 assert.equal((await f.run('open',rider,{EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED:'false'})).status,'unavailable');
 assert.deepEqual(f.counts(),{creates:0,inspects:0,recoveries:0});
 assert.equal((await f.run('open')).status,'created');assert.equal((await f.run('open',owner)).status,'created');assert.equal(f.counts().creates,1);
 assert.equal((await f.run('verify')).status,'pending_review');f.paid();assert.equal((await f.run('verify')).status,'pending_review');f.advance();
 assert.equal((await f.run('verify',owner)).status,'paid_in_full');
 assert.equal((await f.run('open')).status,'paid_in_full');assert.equal((await f.run('verify')).status,'paid_in_full');
 assert.equal(f.db.prepare('SELECT count(*) n FROM standard_payment_settlements').get().n,1);
 const v=readRiderPayment(f.lock.sql,id);assert.equal(v.receiptAvailable,true);assert.equal(v.receivedCents,2375);assert.equal(v.balanceDueCents,0);
});
test('lost checkout response requires owner recovery, never creates another payment link',async t=>{
 const f=await fixture(t);await f.finish();f.fail();
 assert.equal((await f.run('open')).status,'review_required');assert.equal((await f.run('open')).status,'review_required');
 assert.equal((await f.run('recover')).status,'unavailable');assert.equal((await f.run('recover',owner)).status,'recovered');
 assert.equal((await f.run('open')).status,'created');assert.deepEqual(f.counts(),{creates:1,inspects:0,recoveries:1});
 f.wrong();f.paid();f.advance();assert.equal((await f.run('verify')).status,'review_required');
 assert.equal(f.db.prepare('SELECT count(*) n FROM standard_payment_settlements').get().n,0);
});
test('rider HTTP checkout refuses caller fare, foreign origin, and owner recovery',async()=>{
 const origin='https://example.test',path=origin+'/secure-rider/standard-payment/checkout';let calls=0;
 const host=createStandardHostedPaymentHost({origin,role:'rider',authenticate:async()=>rider,dispatch:async()=>{calls++;return {status:'created',url:'https://square.link/u/test'}}});
 const req=(b,source=origin)=>new Request(path,{method:'POST',headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(b)});
 const b={bookingId:id,action:'open'};
 assert.equal((await host(req({...b,amountCents:1}),env)).status,400);
 assert.equal((await host(req({...b,action:'recover'}),env)).status,400);
 assert.equal((await host(req(b,'https://evil.test'),env)).status,403);assert.equal(calls,0);
 assert.equal((await host(req(b),env)).status,200);
});
