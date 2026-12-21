import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {manageFixturePayment,handleStagingSharedPayment,SHARED_OWNER_PATH} from './staging-shared-payment.mjs';
import {handleStagingManualPaymentPage,SHARED_OWNER_PAGE} from './staging-manual-payment-page.mjs';
import {MANUAL_EXCURSION_FIXTURE_KEY,MANUAL_EXCURSION_FIXTURE_RIDER} from './staging-manual-excursion.mjs';
const origin='https://fixture.example',owner={role:'owner',id:'owner@example.test'},bookingId='excursion-manual-'+'a'.repeat(64),rider=MANUAL_EXCURSION_FIXTURE_RIDER;
function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_MANUAL_OWNER_ENABLED:'true',EXCURSION_SHARED_LEDGER_ENABLED:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_OWNER_EMAIL:owner.id,EXCURSION_ACCESS_AUD:'fixture-aud',RESERVATION_LOCK:{idFromName:x=>x}};
 const ctx={id:MANUAL_EXCURSION_FIXTURE_KEY,access:{aud:'fixture-aud',getIdentity:async()=>({email:owner.id})}};
 const impl=new BookingCoordinator({storage},env),now=Date.now();
 const cmd={id:bookingId,commandId:bookingId+'-request',action:'request',expectedRevision:0,input:{acknowledged:true,pickupMs:now+86400000,durationMinutes:120,passengers:2,highDemand:false,pickupFeeCents:0,itinerary:{type:'destination',eventName:'Synthetic excursion',eventAddress:'Synthetic event address',pickup:'Synthetic pickup',dropoff:'Synthetic dropoff',stops:[],description:'Synthetic excursion · Synthetic event address',venueId:'custom'}}};
 const consent={method:'written',estimate:{estimatedTotalCents:12000,pickupFeeCents:0,minimumMinutes:60,policyVersion:'2026-12-17'}};
 assert.equal(impl.createManualExcursion(owner,rider,'b'.repeat(64),cmd,consent,now).status,'requested');
 const perform=(b,over={})=>manageFixturePayment({env,ctx,impl,b:{bookingId,...b},actor:owner,now,...over});
 env.RESERVATION_LOCK.getByName=key=>{assert.equal(key,MANUAL_EXCURSION_FIXTURE_KEY);return {manageFixturePayment:(b,actor)=>manageFixturePayment({env,ctx,impl,b,actor,now})}};
 return {env,ctx,impl,perform};
}
test('fixture owner approval and mixed manual reservation use same authoritative booking; exact replay does not duplicate',async t=>{
 const f=setup(t);let v=await f.perform({action:'read'});assert.equal(v.status,'requested');assert.equal(v.payment.collectibleCents,0);
 v=await f.perform({action:'approve',commandId:'approval',expectedRevision:1});assert.equal(v.status,'awaiting_payment');assert.equal(v.payment.collectibleCents,6000);
 const b={action:'manual',commandId:'partial',expectedRevision:2,purpose:'reservation',method:'cash',amountCents:2000,confirmedReceived:true};
 v=await f.perform(b);assert.equal(v.payment.reservationDueCents,4000);assert.equal((await f.perform(b)).payment.receivedCents,2000);
 v=await f.perform({...b,commandId:'remaining',expectedRevision:3,method:'venmo',amountCents:4000});assert.equal(v.status,'confirmed');assert.equal(v.payment.receivedCents,6000);assert.equal(v.payment.paymentMethod,'mixed');
 assert.equal(f.impl.readSharedRiderPayment(bookingId,{role:'rider',id:rider},Date.now()).paymentMethod,'mixed');
});
test('exact staging HTTP access and fixture validation deny forged owner, foreign origin, no flags and wrong object',async t=>{
 const f=setup(t),request=(b,headers={})=>new Request(origin+SHARED_OWNER_PATH,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify({bookingId,...b})});
 const call=(b,options={})=>handleStagingSharedPayment(request(b,options.headers),options.env??f.env,options.ctx??f.ctx);
 assert.equal((await call({action:'read'})).status,200);
 assert.equal((await call({action:'read'},{ctx:{}})).status,401);
 assert.equal((await call({action:'read'},{headers:{Origin:'https://foreign.example'}})).status,403);
 assert.equal((await call({action:'read'},{env:{...f.env,EXCURSION_SHARED_LEDGER_ENABLED:'false'}})).status,404);
 assert.equal((await call({action:'manual',actor:owner})).status,400);
 await assert.rejects(()=>f.perform({action:'read'},{ctx:{id:'BIG_RED'}}),/unavailable/);
 await assert.rejects(()=>f.perform({action:'read'},{actor:{role:'owner',id:'wrong@example.test'}}),/unavailable/);
});
test('staging page uses actual client with nonce CSP and refuses unauthenticated or disabled access',async t=>{
 const f=setup(t),req=new Request(origin+SHARED_OWNER_PAGE);
 const page=await handleStagingManualPaymentPage(req,f.env,f.ctx);assert.equal(page.status,200);assert.match(page.headers.get('Content-Security-Policy'),/script-src 'nonce-/);
 const html=await page.text();assert.match(html,/Create excursion/);assert.match(html,/Retry same payment record/);assert.match(html,/Synthetic funds received/);
 const script=html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1];assert.doesNotThrow(()=>new Function(script));
 assert.equal((await handleStagingManualPaymentPage(req,f.env,{})).status,401);
 assert.equal((await handleStagingManualPaymentPage(req,{...f.env,EXCURSION_SHARED_LEDGER_ENABLED:'false'},f.ctx)).status,404);
});
