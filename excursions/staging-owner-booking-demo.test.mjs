import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {runOwnerBookingDemo,DEMO_BOOKING_ID} from './staging-owner-booking-demo.mjs';
import {createSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {handleStagingAdmin} from './staging-admin-host.mjs';
const owner={role:'owner',id:'owner@example.test'},origin='https://staging.example';
const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_RIDER_ENABLED:'false',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_OWNER_BOOKING_TEST_ENABLED:'true',EXCURSION_SQUARE_BOOKING_ENABLED:'true',EXCURSION_OWNER_EMAIL:owner.id,EXCURSION_ACCESS_AUD:'test-aud',EXCURSION_STAGING_ORIGIN:origin,RESERVATION_LOCK:{idFromName:n=>n}};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const coordinator=new BookingCoordinator({storage});let time=60000000,creates=0,reads=0,order,receipt;
 const fetcher=async(url,o)=>{
  assert.equal(new URL(url).origin,'https://connect.squareupsandbox.com');const path=new URL(url).pathname;
  if(path==='/v2/online-checkout/payment-links'&&o.method==='POST'){
   creates++;const v=JSON.parse(o.body);assert.equal(v.order.line_items[0].base_price_money.amount,6000);
   order={id:'order',reference_id:v.order.reference_id,location_id:'loc',total_money:{amount:6000,currency:'USD'},state:'OPEN'};
   return Response.json({payment_link:{id:'link',order_id:'order',url:'https://sandbox.square.link/u/test'}});
  }
  if(path==='/v2/online-checkout/payment-links/link'&&o.method==='DELETE'){order={...order,state:'CANCELED'};return Response.json({id:'link',cancelled_order_id:'order'})}
  assert.equal(o.method,'GET');reads++;
  if(path==='/v2/orders/order')return Response.json({order});if(path==='/v2/payments/payment')return Response.json({payment:receipt});throw Error('Unexpected request');
 };
 const square=createSquareHostedCheckout({accessToken:'test-token',locationId:'loc',apiVersion:'2026-01-22',fetcher});
 const run=(action,patch={})=>runOwnerBookingDemo({env,ctx:{id:'BIG_RED'},actor:owner,coordinator,action,now:()=>time,square,...patch});
 return {db,coordinator,run,square,setTime:x=>{time=x},counts:()=>({creates,reads}),pay(){order={...order,state:'COMPLETED',tenders:[{payment_id:'payment',amount_money:{amount:6000,currency:'USD'}}]};receipt={id:'payment',order_id:'order',location_id:'loc',status:'COMPLETED',amount_money:{amount:6000,currency:'USD'},total_money:{amount:6000,currency:'USD'}}}};
}
test('fixed synthetic owner booking lifecycle runs real coordinator + verified adapter',async t=>{
 const f=fixture(t);
 assert.deepEqual((await f.run('status')).allowed,['request']);assert.deepEqual(f.counts(),{creates:0,reads:0});
 assert.equal((await f.run('create')).status,'review_required');
 assert.equal((await f.run('request')).bookingStatus,'requested');assert.equal((await f.run('request')).status,'existing');
 assert.equal(f.db.prepare('SELECT count(*) n FROM booking_state').get().n,1);
 assert.equal((await f.run('approve')).bookingStatus,'awaiting_payment');
 assert.equal((await f.run('create')).url,'https://sandbox.square.link/u/test');
 await f.run('create');assert.equal(f.counts().creates,1);
 assert.equal((await f.run('reconcile')).bookingStatus,'awaiting_payment');
 f.pay();const confirmed=await f.run('reconcile');assert.equal(confirmed.bookingStatus,'confirmed');assert.equal(confirmed.paidCents,6000);assert.equal(confirmed.checkoutStatus,'verified');
 assert.equal(f.db.prepare('SELECT state FROM reservations WHERE id=?').get(DEMO_BOOKING_ID).state,'confirmed');
 assert.equal((await f.run('reconcile')).status,'confirmed');
 assert.equal(f.db.prepare('SELECT count(*) n FROM reservation_payment_dispositions').get().n,1);
 assert.doesNotMatch(JSON.stringify(confirmed),/test-token|owner@example|Synthetic pickup|paymentReference|orderId/);
});
test('expired/cancelled fixture cannot return checkout and unpaid link can be closed',async t=>{
 const f=fixture(t);await f.run('request');const approved=await f.run('approve');await f.run('create');f.setTime(approved.holdExpiresMs+1);
 assert.equal((await f.run('status')).bookingStatus,'hold_expired');assert.equal((await f.run('create')).status,'review_required');
 assert.equal((await f.run('expire')).bookingStatus,'expired');assert.equal((await f.run('close')).status,'cancelled_no_tender');assert.equal(f.counts().creates,1);
});
test('fixture rejects forged actor, wrong coordinator and disabled gates',async t=>{
 const f=fixture(t);
 for(const patch of [{actor:{role:'owner',id:'different@example.test'}},{ctx:{id:'smoke'}},{env:{...env,EXCURSION_RIDER_ENABLED:'true'}},{env:{...env,EXCURSION_ENVIRONMENT:'production'}},{env:{...env,EXCURSION_OWNER_BOOKING_TEST_ENABLED:'false'}},{env:{...env,EXCURSION_SQUARE_BOOKING_ENABLED:'false'}},{action:'arbitrary'}])await assert.rejects(f.run('request',patch));
 assert.equal(f.db.prepare('SELECT count(*) n FROM booking_state').get().n,0);assert.deepEqual(f.counts(),{creates:0,reads:0});
});
test('owner HTTP page validates exact authority and empty same-origin actions, never takes customer fields',async()=>{
 const p='/secure-admin/excursion-booking-test';let calls=0;const active={...env,RESERVATION_LOCK:{idFromName:n=>n,get(id){assert.equal(id,'BIG_RED');return {async runOwnerBookingDemo(action,actor){calls++;assert.equal(action,'status');assert.deepEqual(actor,owner);return {status:'ready'}}}}}};
 const ctx={access:{aud:'test-aud',getIdentity:async()=>({email:owner.id})}};
 const req=(path,method='GET',from=origin,body)=>new Request(origin+path,{method,headers:{Origin:from},...(body===undefined?{}:{body})});
 const page=await handleStagingAdmin(req(p),active,ctx);assert.equal(page.status,200);const html=await page.text();assert.match(html,/Create synthetic booking/);assert.match(page.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);assert.equal(page.headers.get('Cache-Control'),'no-store');assert.doesNotMatch(html,/owner@example.test/);assert.doesNotThrow(()=>new Function(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]));assert.equal(calls,0);
 for(const [r,e,c,status] of [[req(p),active,{},403],[req(p),{...active,EXCURSION_OWNER_BOOKING_TEST_ENABLED:'false'},ctx,404],[req(p+'/status','GET'),active,ctx,405],[req(p+'/status?id=x','POST'),active,ctx,404],[req(p+'/status','POST','https://evil.example'),active,ctx,403],[req(p+'/status','POST',origin,'{"bookingId":"anything"}'),active,ctx,400],[req(p+'/unknown','POST'),active,ctx,404]])assert.equal((await handleStagingAdmin(r,e,c)).status,status);
 assert.equal(calls,0);assert.equal((await handleStagingAdmin(req(p+'/status','POST'),active,ctx)).status,200);assert.equal(calls,1);
});

test('separately gated synthetic trip and balance checkout use the existing verified deposit',async t=>{
 const f=fixture(t);await f.run('request');await f.run('approve');await f.run('create');f.pay();await f.run('reconcile');
 assert.equal((await f.run('simulate-trip')).status,'review_required');
 const active={...env,EXCURSION_SQUARE_BALANCE_ENABLED:'true'};
 const trip=await f.run('simulate-trip',{env:active});assert.equal(trip.bookingStatus,'awaiting_balance');assert.equal(trip.balanceCents,6000);assert.equal(trip.paidCents,6000);
 let paid=false,creates=0;
 const balanceSquare={async createBalanceLink(i){assert.equal(i.amountCents,6000);creates++;return {linkId:'balance-link',orderId:'balance-order',locationId:'loc',url:'https://sandbox.square.link/u/balance'}},async inspectBalance(){return paid?{status:'paid',payment:{verified:true,method:'square',reference:'balance-payment',amountCents:6000,orderId:'balance-order',linkId:'balance-link',locationId:'loc'}}:{status:'unpaid_or_pending'}}};
 const run=action=>f.run(action,{env:active,balanceSquare});
 assert.equal((await run('balance-create')).status,'created');assert.equal((await run('balance-create')).status,'created');assert.equal(creates,1);
 assert.equal((await run('balance-reconcile')).bookingStatus,'awaiting_balance');paid=true;
 const done=await run('balance-reconcile');assert.equal(done.bookingStatus,'completed');assert.equal(done.paidCents,12000);assert.equal(done.balanceCents,0);
 assert.equal((await run('balance-reconcile')).status,'settled');assert.equal(f.db.prepare('SELECT count(*) n FROM excursion_balance_settlements').get().n,1);
});

test('separate refund fixture cannot alter original booking and requires explicit refund submission',async t=>{
 const f=fixture(t);const active={...env,EXCURSION_SQUARE_REFUND_ENABLED:'true'};
 const run=(action,patch={})=>f.run('refund-'+action,{env:active,...patch});
 await assert.rejects(f.run('refund-request'));
 await f.run('request');const original=f.db.prepare('SELECT record FROM booking_state WHERE id=?').get(DEMO_BOOKING_ID).record;
 assert.equal((await run('request')).bookingStatus,'requested');await run('approve');await run('create');f.pay();await run('reconcile');
 const cancelled=await run('cancel');assert.equal(cancelled.bookingStatus,'cancelled');assert.equal(cancelled.refundDetail,'refund_due');
 let submits=0;const refundSquare={async refundReservation(i){submits++;assert.equal(i.amountCents,6000);assert.equal(i.paymentId,'payment');return {reference:'refund',paymentId:'payment',amountCents:6000,status:'COMPLETED',verified:true}}};
 const done=await run('submit-refund',{refundSquare});assert.equal(done.refundedCents,6000);assert.equal(done.refundDetail,'refunded');
 await run('submit-refund',{refundSquare});assert.equal(submits,1);assert.equal(f.db.prepare('SELECT record FROM booking_state WHERE id=?').get(DEMO_BOOKING_ID).record,original);
});

test('audit checkpoint HTTP route is owner-only, read-only and gated',async()=>{
 const p='/secure-admin/reconciliation-audit';let calls=0;
 const active={...env,EXCURSION_RECONCILIATION_AUDIT_ENABLED:'true',RESERVATION_LOCK:{idFromName:n=>n,get(id){assert.equal(id,'BIG_RED');return {async readReconciliationAudit(actor){calls++;assert.deepEqual(actor,owner);return {status:'executed',scanned:2}}}}}};
 const ctx={access:{aud:'test-aud',getIdentity:async()=>({email:owner.id})}};
 const req=(method='GET')=>new Request(origin+p,{method});
 assert.equal((await handleStagingAdmin(req(),active,{})).status,403);
 assert.equal((await handleStagingAdmin(req(),{...active,EXCURSION_RECONCILIATION_AUDIT_ENABLED:'false'},ctx)).status,404);
 assert.equal((await handleStagingAdmin(req('POST'),active,ctx)).status,405);
 assert.equal(calls,0);const r=await handleStagingAdmin(req(),active,ctx);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.deepEqual(await r.json(),{status:'executed',scanned:2});assert.equal(calls,1);
});

test('financial automation page is read-only owner-only and distinguishes pending from zero',async()=>{
 const p='/secure-admin/financial-automation';let calls=0;
 const active={...env,EXCURSION_RECONCILIATION_AUDIT_ENABLED:'true',RESERVATION_LOCK:{idFromName:n=>n,get(){return {async readReconciliationAudit(){calls++;return {status:'executed',scanned:2,reviewCount:0}},async readFeeCheckpoint(){calls++;return {status:'awaiting_first_run'}}}}}};
 const ctx={access:{aud:'test-aud',getIdentity:async()=>({email:owner.id})}};
 assert.equal((await handleStagingAdmin(new Request(origin+p),active,{})).status,403);
 assert.equal((await handleStagingAdmin(new Request(origin+p,{method:'POST'}),active,ctx)).status,405);assert.equal(calls,0);
 const r=await handleStagingAdmin(new Request(origin+p),active,ctx);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');const html=await r.text();assert.match(html,/Awaiting first run/);assert.match(html,/Needs review<\/dt><dd>0/);assert.match(html,/Payments checked<\/dt><dd>—/);assert.doesNotMatch(html,/<script|owner@example/);assert.equal(calls,2);
});

import {nextDemoStep} from './staging-owner-booking-page.mjs';
test('guided owner workflow recommends only available actions and preserves explicit payment steps',()=>{
 assert.equal(nextDemoStep({bookingStatus:'not_created',allowed:['request']}).action,'request');
 assert.equal(nextDemoStep({bookingStatus:'awaiting_payment',checkoutStatus:'created',allowed:['create','reconcile']},true).action,'link');
 assert.equal(nextDemoStep({bookingStatus:'awaiting_payment',checkoutStatus:'created',allowed:['create','reconcile']}).action,'reconcile');
 assert.equal(nextDemoStep({bookingStatus:'confirmed',allowed:['reconcile','simulate-trip']}).action,'simulate-trip');
 assert.equal(nextDemoStep({bookingStatus:'confirmed',allowed:['cancel','reconcile']},false,true).action,'cancel');
 assert.equal(nextDemoStep({bookingStatus:'awaiting_balance',balanceStatus:'created',allowed:['balance-create','balance-reconcile']}).action,'balance-reconcile');
 assert.equal(nextDemoStep({bookingStatus:'completed',allowed:['balance-reconcile']}).action,'status');
 assert.equal(nextDemoStep({refundDetail:'refund_due',allowed:['submit-refund']},false,true).action,'submit-refund');
 assert.equal(nextDemoStep({status:'review_required',allowed:['create']}).action,'status');
 assert.equal(nextDemoStep({bookingStatus:'confirmed',allowed:[]}).action,'status');
});

import {runFixtureRequest,REQUEST_FIXTURE_ID,submitFixtureRequest} from './staging-rider-request.mjs';
import {POLICY} from './domain.mjs';
test('authenticated request creates one owned pending fixture, rejects changes and never touches existing booking or payment',async t=>{
 const f=fixture(t);await f.run('request');const actor={role:'rider',id:'brc-owner-sandbox-rider-v1'},draft={durationMinutes:135,passengers:3,acknowledged:true,policyVersion:POLICY.version};
 const active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true'};
 const run=(patch={})=>runFixtureRequest({env:active,ctx:{id:'BIG_RED'},coordinator:f.coordinator,draft,actor,now:60000000,...patch});
 for(const patch of [{actor:{role:'rider',id:'other'}},{ctx:{id:'other'}},{env:{...active,EXCURSION_RIDER_ENABLED:'true'}},{draft:{...draft,acknowledged:false}},{draft:{...draft,pickupFeeCents:0}}])assert.throws(()=>run(patch));
 assert.equal(run().bookingStatus,'requested');assert.equal(run({now:60001000}).status,'existing');assert.equal(run({draft:{...draft,passengers:4}}).status,'conflict');
 assert.equal(f.db.prepare('SELECT count(*) n FROM booking_state').get().n,2);
 assert.equal(f.coordinator.readOwnedContext(REQUEST_FIXTURE_ID,actor).booking.paidCents,0);
 assert.equal(f.coordinator.readOwnedContext(REQUEST_FIXTURE_ID,{role:'rider',id:'other'}),null);
 assert.equal(f.coordinator.readOwnedContext(DEMO_BOOKING_ID,actor).booking.durationMinutes,120);
 assert.deepEqual(f.counts(),{creates:0,reads:0});
});
test('request HTTP adapter rejects untrusted session, pricing and missing acknowledgement before RPC',async()=>{
 const actor={role:'rider',id:'brc-owner-sandbox-rider-v1'},draft={durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version};let calls=0;
 const active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',RESERVATION_LOCK:{getByName(n){assert.equal(n,'BIG_RED');return {submitFixtureRequest(d,a){calls++;assert.deepEqual(d,draft);assert.deepEqual(a,actor);return {status:'requested',bookingStatus:'requested',durationMinutes:120,passengers:2}}}}}};
 const req=(d,from=origin)=>new Request(origin+'/secure-admin/rider-fixture/request',{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(d)});
 assert.equal((await submitFixtureRequest(req(draft),null,active)).status,401);
 assert.equal((await submitFixtureRequest(req(draft,'https://evil.example'),actor,active)).status,403);
 assert.equal((await submitFixtureRequest(req({...draft,acknowledged:false}),actor,active)).status,400);
 assert.equal((await submitFixtureRequest(req({...draft,bookingId:'other'}),actor,active)).status,400);
 assert.equal(calls,0);const r=await submitFixtureRequest(req(draft),actor,active);assert.equal(r.status,200);assert.equal((await r.json()).paymentCreated,false);assert.equal(calls,1);
});

import {readFixtureRequest} from './staging-rider-request.mjs';
test('owner review reads only fixed rider request without creating booking or payment',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true'};
 const read=(patch={})=>readFixtureRequest({env:active,ctx:{id:'BIG_RED'},coordinator:f.coordinator,actor:owner,...patch});
 assert.deepEqual(read(),{status:'not_submitted'});
 assert.throws(()=>read({actor:{role:'rider',id:'brc-owner-sandbox-rider-v1'}}));
 assert.throws(()=>read({actor:{role:'owner',id:'other'}}));
 assert.throws(()=>read({ctx:{id:'other'}}));
 runFixtureRequest({env:active,ctx:{id:'BIG_RED'},coordinator:f.coordinator,actor:{role:'rider',id:'brc-owner-sandbox-rider-v1'},draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now:60000000});
 const v=read();assert.equal(v.status,'recorded');assert.equal(v.bookingStatus,'requested');assert.equal(v.durationMinutes,120);assert.equal(v.passengers,2);assert.equal(v.paidCents,0);assert.deepEqual(f.counts(),{creates:0,reads:0});
 assert.doesNotMatch(JSON.stringify(v),/Synthetic pickup|owner@example|brc-owner/);
});
test('owner review HTTP route rejects missing identity and mutations',async()=>{
 let calls=0;const active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',RESERVATION_LOCK:{idFromName:n=>n,get(n){assert.equal(n,'BIG_RED');return {readFixtureRequest(a){assert.deepEqual(a,owner);calls++;return {status:'not_submitted'}}}}}};
 const ctx={access:{aud:'test-aud',getIdentity:async()=>({email:owner.id})}};
 const url=origin+'/secure-admin/excursion-request-review';
 assert.equal((await handleStagingAdmin(new Request(url),active,{})).status,403);
 assert.equal((await handleStagingAdmin(new Request(url,{method:'POST'}),active,ctx)).status,405);
 assert.equal((await handleStagingAdmin(new Request(url),{...active,EXCURSION_RIDER_ENABLED:'true'},ctx)).status,404);
 const r=await handleStagingAdmin(new Request(url),active,ctx);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.deepEqual(await r.json(),{status:'not_submitted'});assert.equal(calls,1);
});

import {approveFixtureRequest} from './staging-rider-request.mjs';
test('owner approval establishes one hold without payment and rejects conflicting reservation',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true'},actor={role:'rider',id:'brc-owner-sandbox-rider-v1'},now=60000000;
 runFixtureRequest({env:active,ctx:{id:'BIG_RED'},coordinator:f.coordinator,actor,draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now});
 const run=(patch={})=>approveFixtureRequest({env:active,ctx:{id:'BIG_RED'},coordinator:f.coordinator,actor:owner,now,...patch});
 assert.throws(()=>run({actor}));assert.throws(()=>run({ctx:{id:'other'}}));
 const v=run();assert.equal(v.approval,'approved');assert.equal(v.bookingStatus,'awaiting_payment');assert.equal(v.holdExpiresMs,now+3600000);assert.equal(v.paidCents,0);
 assert.equal(run({now:now+1000}).holdExpiresMs,v.holdExpiresMs);assert.equal(run({now:v.holdExpiresMs}).approval,'hold_expired');assert.deepEqual(f.counts(),{creates:0,reads:0});
});
test('driver approval respects existing coordinator schedule conflict',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true'},actor={role:'rider',id:'brc-owner-sandbox-rider-v1'},now=100000000;
 f.setTime(now);await f.run('request');await f.run('approve');
 runFixtureRequest({env:active,ctx:{id:'BIG_RED'},coordinator:f.coordinator,actor,draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now:now-21*3600000});
 const v=approveFixtureRequest({env:active,ctx:{id:'BIG_RED'},coordinator:f.coordinator,actor:owner,now});assert.equal(v.approval,'review_required');assert.equal(v.bookingStatus,'requested');assert.equal(v.paidCents,0);
});
test('driver page and approval route enforce owner, exact origin and empty POST',async()=>{
 let calls=0;const active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',RESERVATION_LOCK:{idFromName:n=>n,get(n){assert.equal(n,'BIG_RED');return {approveFixtureRequest(a){assert.deepEqual(a,owner);calls++;return {approval:'approved'}}}}}};
 const ctx={access:{aud:'test-aud',getIdentity:async()=>({email:owner.id})}},url=origin+'/secure-admin/excursion-request-approve';
 const req=(method='POST',from=origin,body)=>new Request(url,{method,headers:{Origin:from},...(body===undefined?{}:{body})});
 assert.equal((await handleStagingAdmin(req(),active,{})).status,403);assert.equal((await handleStagingAdmin(req('GET'),active,ctx)).status,405);assert.equal((await handleStagingAdmin(req('POST','https://evil.example'),active,ctx)).status,403);assert.equal((await handleStagingAdmin(req('POST',origin,'{}'),active,ctx)).status,400);assert.equal(calls,0);
 const page=await handleStagingAdmin(new Request(origin+'/secure-admin/excursion-request-driver'),active,ctx);assert.equal(page.status,200);const html=await page.text();assert.match(html,/Approve test request/);assert.doesNotThrow(()=>new Function(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]));assert.equal(calls,0);
 assert.equal((await handleStagingAdmin(req(),active,ctx)).status,200);assert.equal(calls,1);
});

import {runFixtureReservation} from './staging-rider-request.mjs';
test('rider reservation requires both actors and a live hold, exact Sandbox amount, single link and verified confirmation',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true'},rider={role:'rider',id:'brc-owner-sandbox-rider-v1'},ctx={id:'BIG_RED'};let now=60000000;
 const run=(action,patch={})=>runFixtureReservation({env:active,ctx,coordinator:f.coordinator,owner,rider,action,now:()=>now,square:f.square,...patch});
 assert.equal((await run('status')).bookingStatus,'not_submitted');
 await assert.rejects(run('status',{rider:{role:'rider',id:'other'}}));
 await assert.rejects(run('status',{owner:rider}));
 await assert.rejects(run('status',{env:{...active,EXCURSION_RIDER_RESERVATION_ENABLED:'false'}}));
 await assert.rejects(run('status',{ctx:{id:'other'}}));
 runFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:rider,draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now});
 assert.equal((await run('create')).status,'review_required');
 const approved=approveFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});
 assert.equal((await run('status')).summary,null);assert.deepEqual((await run('status')).allowed,['create']);assert.deepEqual(f.counts(),{creates:0,reads:0});
 assert.equal((await run('create')).url,'https://sandbox.square.link/u/test');
 assert.equal((await run('create')).status,'created');assert.equal(f.counts().creates,1);
 assert.equal((await run('reconcile')).status,'pending_review');
 assert.equal(f.coordinator.readOwnedContext(REQUEST_FIXTURE_ID,rider).booking.paidCents,0);
 f.pay();const confirmed=await run('reconcile');assert.equal(confirmed.status,'confirmed');assert.equal(confirmed.bookingStatus,'confirmed');assert.equal(confirmed.paidCents,6000);
 assert.equal(confirmed.holdExpiresMs,null);
 const before=f.counts(),status=await run('status');
 const driver=readFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});
 assert.deepEqual(status.summary,{pickupMs:now+86400000,durationMinutes:120,passengers:2,estimatedTotalCents:12000,estimatedRemainingCents:6000});
 assert.deepEqual(driver.summary,status.summary);assert.equal(driver.holdExpiresMs,null);assert.deepEqual(f.counts(),before);
 assert.equal(f.coordinator.readOwnedContext(REQUEST_FIXTURE_ID,rider).booking.holdExpiresMs,approved.holdExpiresMs);
 assert.doesNotMatch(JSON.stringify(status.summary),/payment|reference|Synthetic pickup|owner@example/);
 assert.equal((await run('create')).status,'review_required');assert.equal(f.counts().creates,1);
 assert.equal(approved.holdExpiresMs,now+3600000);
});
test('expired rider reservation cannot create or recover; delayed verified receipt is not confirmed',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true'},rider={role:'rider',id:'brc-owner-sandbox-rider-v1'},ctx={id:'BIG_RED'};let now=60000000;
 const run=action=>runFixtureReservation({env:active,ctx,coordinator:f.coordinator,owner,rider,action,now:()=>now,square:f.square});
 runFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:rider,draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now});
 const approved=approveFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});
 await run('create');now=approved.holdExpiresMs;
 assert.equal((await run('status')).bookingStatus,'hold_expired');assert.equal((await run('create')).status,'review_required');assert.equal((await run('recover')).status,'review_required');assert.equal(f.counts().creates,1);
 f.pay();const late=await run('reconcile');assert.equal(late.status,'refund_pending');assert.notEqual(late.bookingStatus,'confirmed');
});

import {PREVIOUS_REQUEST_FIXTURE_ID} from './staging-rider-request.mjs';
function previousFixture(f,rider,now){
 const id=PREVIOUS_REQUEST_FIXTURE_ID;
 assert.equal(f.coordinator.executeForRider({id,commandId:id+'-request',action:'request',expectedRevision:0,input:{pickupMs:now+86400000,durationMinutes:120,passengers:2,itinerary:{type:'private',pickup:'Synthetic pickup',dropoff:'Synthetic dropoff',description:'Authenticated Sandbox request'}}},rider,now).ok,true);
 const revision=f.db.prepare('SELECT revision FROM booking_state WHERE id=?').get(id).revision;
 assert.equal(f.coordinator.execute({id,commandId:id+'-approve',action:'approve',expectedRevision:revision,input:{repositionMinutes:15,bufferMinutes:15}},now).ok,true);
 return f.coordinator.readOwnedContext(id,rider).booking;
}
test('explicit v2 request preserves old expired hold and uses new independent booking and payment',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true'},rider={role:'rider',id:'brc-owner-sandbox-rider-v1'},ctx={id:'BIG_RED'};
 let now=60000000;const prior=previousFixture(f,rider,now);
 const draft={durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},submit=()=>runFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:rider,draft,now});
 const run=action=>runFixtureReservation({env:active,ctx,coordinator:f.coordinator,owner,rider,action,now:()=>now,square:f.square});
 assert.equal(submit().status,'existing');assert.equal(f.coordinator.readOwnedContext(REQUEST_FIXTURE_ID,rider),null);
 now=prior.holdExpiresMs+3600000;assert.equal((await run('status')).bookingStatus,'not_submitted');assert.equal(submit().status,'requested');assert.equal(submit().status,'existing');
 assert.deepEqual(f.coordinator.readOwnedContext(PREVIOUS_REQUEST_FIXTURE_ID,rider).booking,prior);
 const approved=approveFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});assert.equal(approved.approval,'approved');assert.equal(approved.holdExpiresMs,now+3600000);
 assert.equal((await run('create')).status,'created');f.pay();assert.equal((await run('reconcile')).status,'confirmed');
 assert.deepEqual(f.coordinator.readOwnedContext(PREVIOUS_REQUEST_FIXTURE_ID,rider).booking,prior);assert.equal(f.coordinator.hostedCheckout.get(PREVIOUS_REQUEST_FIXTURE_ID),null);
});
test('unresolved prior checkout stays selected even after expiry; no fresh booking created',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true'},rider={role:'rider',id:'brc-owner-sandbox-rider-v1'},ctx={id:'BIG_RED'};
 let now=60000000;const prior=previousFixture(f,rider,now);
 const run=action=>runFixtureReservation({env:active,ctx,coordinator:f.coordinator,owner,rider,action,now:()=>now,square:f.square});
 assert.equal((await run('create')).status,'created');now=prior.holdExpiresMs;
 const status=await run('status');assert.equal(status.bookingStatus,'hold_expired');assert.deepEqual(status.allowed,['reconcile']);
 const draft={durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version};
 assert.equal(runFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:rider,draft,now}).status,'existing');
 assert.equal(f.coordinator.readOwnedContext(REQUEST_FIXTURE_ID,rider),null);
 assert.equal((await run('create')).status,'review_required');
 f.pay();assert.equal((await run('reconcile')).status,'refund_pending');
});

test('driver summary hides historical hold only after confirmation and renders matching estimates',async()=>{
 const active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true'};
 const ctx={access:{aud:'test-aud',getIdentity:async()=>({email:owner.id})}};
 const page=await handleStagingAdmin(new Request(origin+'/secure-admin/excursion-request-driver'),active,ctx);
 const html=await page.text(),script=html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1].replace("run(false);","return {run};");
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,textContent:'',addEventListener(){}});return nodes.get(id)};
 let confirmed=false;const data=()=>({status:'recorded',bookingStatus:confirmed?'confirmed':'awaiting_payment',pickupMs:Date.now()+86400000,durationMinutes:120,passengers:2,paidCents:confirmed?6000:0,holdExpiresMs:confirmed?null:Date.now()+3600000,summary:confirmed?{estimatedTotalCents:12000,estimatedRemainingCents:6000}:null});
 const ui=new Function('document','fetch',script)({getElementById:node,querySelectorAll:()=>['estimated-total','estimated-remaining','estimate-label'].map(node)},async(url,opts)=>{assert.equal(opts.method,'GET');return Response.json(data())});
 await ui.run(false);assert.equal(node('hold-label').hidden,false);assert.equal(node('estimated-total').hidden,true);
 confirmed=true;await ui.run(false);assert.equal(node('hold-label').hidden,true);assert.equal(node('hold').hidden,true);assert.equal(node('estimated-total').hidden,false);assert.equal(node('estimated-total').textContent,'$120.00');assert.equal(node('estimated-remaining').textContent,'$60.00');assert.equal(node('approve').disabled,true);
});

import {runFixtureTrip} from './staging-rider-request.mjs';
test('driver simulation uses fixed verified rider booking and durable server-owned clock without payments',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true',EXCURSION_RIDER_TRIP_SIMULATION_ENABLED:'true'},rider={role:'rider',id:'brc-owner-sandbox-rider-v1'},ctx={id:'BIG_RED'},now=60000000;
 const trip=(action,patch={})=>runFixtureTrip({env:active,ctx,coordinator:f.coordinator,actor:owner,action,now,...patch});
 const run=action=>runFixtureReservation({env:active,ctx,coordinator:f.coordinator,owner,rider,action,now:()=>now,square:f.square});
 assert.equal(trip('arrive').tripAction,'review_required');
 runFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:rider,draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now});
 approveFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});
 assert.equal(trip('start').tripAction,'review_required');
 await run('create');f.pay();await run('reconcile');
 assert.throws(()=>trip('arrive',{actor:rider}));assert.throws(()=>trip('arrive',{env:{...active,EXCURSION_RIDER_TRIP_SIMULATION_ENABLED:'false'}}));assert.throws(()=>trip('arrive',{ctx:{id:'wrong'}}));
 const before=f.counts(),pickup=now+86400000;
 assert.equal(trip('finish').tripAction,'review_required');
 const arrival=trip('arrive');assert.equal(arrival.trip.arrivalMs,pickup);assert.equal(arrival.bookingStatus,'confirmed');assert.deepEqual(arrival.trip.allowed,['start']);
 assert.equal(trip('arrive').tripAction,'review_required');
 const started=trip('start');assert.equal(started.bookingStatus,'active');assert.equal(started.trip.startMs,pickup);assert.equal(started.trip.elapsedMinutes,0);assert.equal(started.trip.fareCents,6000);assert.equal(started.trip.balanceCents,0);
 assert.equal(trip('start').tripAction,'review_required');
 const advanced=trip('advance');assert.equal(advanced.trip.elapsedMinutes,120);assert.equal(advanced.trip.fareCents,12000);assert.equal(advanced.trip.balanceCents,6000);assert.equal(trip('advance').tripAction,'review_required');
 const riderStatus=await run('status');assert.equal(riderStatus.trip.fareCents,12000);assert.equal(riderStatus.trip.allowed,undefined);assert.equal(riderStatus.trip.blocked,undefined);
 const done=trip('finish');assert.equal(done.bookingStatus,'awaiting_balance');assert.equal(done.trip.balanceCents,6000);assert.equal(done.paidCents,6000);assert.equal(done.trip.endMs,pickup+120*60000);assert.equal(done.holdExpiresMs,null);assert.equal(trip('finish').tripAction,'review_required');assert.deepEqual(f.counts(),before);
 const persisted=readFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});assert.equal(persisted.trip.balanceCents,6000);assert.equal(persisted.trip.elapsedMinutes,120);assert.equal(f.coordinator.hostedBalance.get(REQUEST_FIXTURE_ID),null);
});
test('driver simulation blocks other live staging holds before clock movement',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true',EXCURSION_RIDER_TRIP_SIMULATION_ENABLED:'true'},rider={role:'rider',id:'brc-owner-sandbox-rider-v1'},ctx={id:'BIG_RED'},now=60000000;
 runFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:rider,draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now});approveFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});
 const run=action=>runFixtureReservation({env:active,ctx,coordinator:f.coordinator,owner,rider,action,now:()=>now,square:f.square});await run('create');f.pay();await run('reconcile');
 assert.equal(f.coordinator.execute({id:'other',commandId:'other-reserve',action:'standard_reserve',expectedRevision:0,input:{startMs:now+60000,endMs:now+3600000,bufferMs:0}},now).ok,true);
 const before=f.db.prepare('SELECT * FROM reservations').all();const v=runFixtureTrip({env:active,ctx,coordinator:f.coordinator,actor:owner,action:'arrive',now});assert.equal(v.tripAction,'review_required');assert.equal(v.trip.blocked,true);assert.deepEqual(f.db.prepare('SELECT * FROM reservations').all(),before);
});
test('trip HTTP mutation requires explicit staging gate, verified owner, exact action, same origin and empty POST',async()=>{
 let calls=0;const active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true',EXCURSION_RIDER_TRIP_SIMULATION_ENABLED:'true',RESERVATION_LOCK:{idFromName:n=>n,get(n){assert.equal(n,'BIG_RED');return {runFixtureTrip(a,o){assert.equal(a,'arrive');assert.deepEqual(o,owner);calls++;return {tripAction:'arrived'}}}}}};
 const ctx={access:{aud:'test-aud',getIdentity:async()=>({email:owner.id})}},url=origin+'/secure-admin/excursion-trip-arrive';
 const req=(method='POST',from=origin,body,path=url)=>new Request(path,{method,headers:{Origin:from},...(body===undefined?{}:{body})});
 assert.equal((await handleStagingAdmin(req(),{...active,EXCURSION_RIDER_TRIP_SIMULATION_ENABLED:'false'},ctx)).status,404);assert.equal((await handleStagingAdmin(req(),active,{})).status,403);assert.equal((await handleStagingAdmin(req('GET'),active,ctx)).status,405);
 assert.equal((await handleStagingAdmin(req('POST','https://evil.example'),active,ctx)).status,403);assert.equal((await handleStagingAdmin(req('POST',origin,'{"clock":1}'),active,ctx)).status,400);assert.equal((await handleStagingAdmin(req('POST',origin,undefined,url+'?bookingId=other'),active,ctx)).status,404);assert.equal(calls,0);
 const page=await handleStagingAdmin(new Request(origin+'/secure-admin/excursion-request-driver'),active,ctx);const html=await page.text();assert.match(html,/Simulate scheduled arrival/);assert.match(html,/Advance to planned end/);assert.doesNotThrow(()=>new Function(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]));
 assert.equal((await handleStagingAdmin(req(),active,ctx)).status,200);assert.equal(calls,1);
});

test('authenticated rider final balance uses separate verified payment, credits reservation and exposes receipt summary exactly once',async t=>{
 const f=fixture(t),active={...env,EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_RIDER_RESERVATION_ENABLED:'true',EXCURSION_RIDER_TRIP_SIMULATION_ENABLED:'true',EXCURSION_RIDER_BALANCE_ENABLED:'true',EXCURSION_SQUARE_BALANCE_ENABLED:'true'},rider={role:'rider',id:'brc-owner-sandbox-rider-v1'},ctx={id:'BIG_RED'},now=60000000;
 let order,payment,creates=0,reads=0;
 const balanceSquare=createSquareHostedCheckout({accessToken:'fake',locationId:'loc',apiVersion:'2026-01-22',purpose:'balance',fetcher:async(url,options)=>{
  const u=new URL(url);assert.equal(u.origin,'https://connect.squareupsandbox.com');
  if(u.pathname==='/v2/online-checkout/payment-links'&&options.method==='POST'){creates++;const d=JSON.parse(options.body);assert.equal(d.order.line_items[0].base_price_money.amount,6000);order={id:'balance-order',reference_id:d.order.reference_id,location_id:'loc',total_money:{amount:6000,currency:'USD'},state:'OPEN'};return Response.json({payment_link:{id:'balance-link',order_id:'balance-order',url:'https://sandbox.square.link/u/balance'}})}
  assert.equal(options.method,'GET');reads++;if(u.pathname==='/v2/orders/balance-order')return Response.json({order});if(u.pathname==='/v2/payments/balance-payment')return Response.json({payment});throw Error('unexpected');
 }});
 const run=(action,patch={})=>runFixtureReservation({env:active,ctx,coordinator:f.coordinator,owner,rider,action,now:()=>now,square:f.square,balanceSquare,...patch});
 assert.equal((await run('balance-create')).status,'review_required');
 runFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:rider,draft:{durationMinutes:120,passengers:2,acknowledged:true,policyVersion:POLICY.version},now});approveFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now});
 await run('create');f.pay();await run('reconcile');assert.equal((await run('balance-create')).status,'review_required');
 for(const action of ['arrive','start','advance','finish'])runFixtureTrip({env:active,ctx,coordinator:f.coordinator,actor:owner,action,now});
 const status=await run('status');assert.deepEqual(status.balance,{totalCents:12000,receivedCents:6000,balanceDueCents:6000,receiptAvailable:false,allowed:['create']});assert.equal(creates,0);assert.equal(reads,0);
 await assert.rejects(run('balance-create',{rider:{role:'rider',id:'other'}}));await assert.rejects(run('balance-create',{owner:rider}));await assert.rejects(run('balance-create',{env:{...active,EXCURSION_RIDER_BALANCE_ENABLED:'false'}}));await assert.rejects(run('balance-create',{ctx:{id:'other'}}));
 const first=await run('balance-create');assert.equal(first.url,'https://sandbox.square.link/u/balance');assert.equal((await run('balance-create')).url,first.url);assert.equal(creates,1);
 const pending=await run('balance-reconcile');assert.equal(pending.bookingStatus,'awaiting_balance');assert.equal(pending.paidCents,6000);assert.equal(pending.balance.receiptAvailable,false);
 order={...order,state:'COMPLETED',tenders:[{payment_id:'balance-payment',amount_money:{amount:6000,currency:'USD'}}]};payment={id:'balance-payment',order_id:'balance-order',location_id:'loc',status:'COMPLETED',amount_money:{amount:6000,currency:'USD'},total_money:{amount:6000,currency:'USD'}};
 const done=await run('balance-reconcile');assert.equal(done.status,'settled');assert.equal(done.bookingStatus,'completed');assert.equal(done.paidCents,12000);assert.deepEqual(done.balance,{totalCents:12000,receivedCents:12000,balanceDueCents:0,receiptAvailable:true,allowed:[]});
 assert.equal((await run('balance-create')).status,'review_required');assert.equal((await run('balance-reconcile')).status,'review_required');assert.equal(creates,1);assert.equal(f.db.prepare('SELECT count(*) n FROM excursion_balance_settlements').get().n,1);
 assert.deepEqual((await run('status')).balance,done.balance);assert.deepEqual(readFixtureRequest({env:active,ctx,coordinator:f.coordinator,actor:owner,now}).balance,done.balance);
 assert.doesNotMatch(JSON.stringify(done.balance),/balance-payment|balance-order|owner@example|brc-rider/);
});
