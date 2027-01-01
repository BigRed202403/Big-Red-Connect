import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {createManualExcursionService,createManualExcursionHost} from './manual-excursion-booking.mjs';
const owner={role:'owner',id:'owner-a'},rider={role:'rider',id:'rider-a'},now=1000000,pickup=now+3600000;
const origin='https://bigredconnectokc.com';
const draft={phone:'4055550100',pickupMs:pickup,durationMinutes:120,passengers:3,eventName:'Test event',eventAddress:'Event location',pickup:'Pickup',stops:['Stop 1'],dropoff:'Dropoff',venueId:'custom'};
const input={action:'create',draft,requestId:'one',estimate:{estimatedTotalCents:12000,pickupFeeCents:0,minimumMinutes:60,policyVersion:'2026-12-17'},consent:{accepted:true,method:'written'}};
function fixture(t,{env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_MANUAL_OWNER_ENABLED:'true'},identity={riderId:rider.id,phone:'+14055550100'},pricing={highDemand:false,pickupFeeCents:0,venueLabel:'Custom itinerary'}}={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage},env);let prices=0,identities=0;
 const service=createManualExcursionService({clock:()=>now,resolvePricing:async({actor})=>{assert.equal(actor.role,'owner');prices++;return pricing},resolveReviewedRider:async(actor,phone)=>{assert.equal(actor.role,'owner');assert.equal(phone,'+14055550100');identities++;return identity},coordinator:{findManualExcursion:(...a)=>c.findManualExcursion(...a),createManualExcursion:(...a)=>c.createManualExcursion(...a,now),recoverManualExcursion:(...a)=>c.recoverManualExcursion(...a)}});
 return {db,c,service,counts:()=>({prices,identities}),count:table=>db.prepare('SELECT count(*) AS n FROM '+table).get().n};
}
test('owner creates one requested excursion, with atomic owner provenance and reviewed rider ownership',async t=>{
 const f=fixture(t);
 const quote=await f.service(owner,{action:'quote',draft});assert.equal(quote.estimate.reservationCents,6000);assert.equal(quote.estimate.estimatedAfterReservationCents,6000);
 const result=await f.service(owner,input);assert.equal(result.status,'requested');assert.equal(result.revision,1);
 const context=f.c.readOwnedContext(result.bookingId,rider);assert.equal(context.booking.status,'requested');assert.equal(context.booking.paidCents,0);assert.equal(context.booking.termsAcknowledgedMs,now);assert.equal(context.booking.itinerary.eventName,'Test event');assert.deepEqual(context.booking.itinerary.stops,['Stop 1']);
 assert.equal(f.c.readOwnedContext(result.bookingId,{role:'rider',id:'rider-other'}),null);
 const audit=f.db.prepare('SELECT * FROM owner_excursion_requests').get();assert.equal(audit.owner_id,owner.id);assert.equal(audit.rider_id,rider.id);assert.equal(JSON.parse(audit.consent).method,'written');assert.equal(audit.created_ms,now);
 assert.equal(f.count('booking_state'),1);assert.equal(f.count('booking_projection'),1);assert.equal(f.count('booking_rider_owners'),1);assert.equal(f.count('payment_references'),0);
 const before=f.counts();assert.deepEqual(await f.service(owner,input),result);assert.deepEqual(f.counts(),before);
 assert.equal((await f.service(owner,{...input,draft:{...draft,eventName:'Changed event'}})).status,'conflict');assert.equal(f.count('booking_state'),1);
});
test('stale estimate and unreviewed identity do not create an excursion',async t=>{
 const f=fixture(t,{pricing:{highDemand:true,pickupFeeCents:1000},identity:null});
 const stale=await f.service(owner,input);assert.equal(stale.status,'quote_changed');assert.equal(stale.estimate.minimumMinutes,120);assert.equal(stale.estimate.estimatedTotalCents,13000);assert.equal(f.counts().identities,0);
 const result=await f.service(owner,{...input,estimate:{estimatedTotalCents:13000,pickupFeeCents:1000,minimumMinutes:120,policyVersion:'2026-12-17'}});assert.equal(result.status,'identity_review_required');assert.equal(f.count('booking_state'),0);
});
test('requires owner, consent, correct duration and verified rider phone',async t=>{
 const f=fixture(t,{identity:{riderId:rider.id,phone:'+14055550101'}});
 await assert.rejects(f.service(rider,input),/Owner required/);
 await assert.rejects(f.service(owner,{...input,consent:{accepted:false,method:'written'}}),/Invalid/);
 await assert.rejects(f.service(owner,{...input,draft:{...draft,durationMinutes:61}}),/Invalid/);
 assert.equal((await f.service(owner,input)).status,'identity_review_required');assert.equal(f.count('booking_state'),0);
});
test('failed owner audit insert rolls back booking, projection, ownership and command',async t=>{
 const f=fixture(t);
 f.db.exec("CREATE TRIGGER blocked BEFORE INSERT ON owner_excursion_requests BEGIN SELECT RAISE(ABORT,'injected'); END");
 await assert.rejects(f.service(owner,input),/injected/);
 for(const table of ['booking_state','booking_projection','booking_rider_owners','booking_commands','owner_excursion_requests'])assert.equal(f.count(table),0,table);
 f.db.exec('DROP TRIGGER blocked');assert.equal((await f.service(owner,input)).status,'requested');
});
test('production coordinator rejects this unfinished owner-create capability even with flag',async t=>{
 const f=fixture(t,{env:{EXCURSION_ENVIRONMENT:'production',EXCURSION_MANUAL_OWNER_ENABLED:'true'}});
 await assert.rejects(f.service(owner,input),/Manual excursion unavailable/);assert.equal(f.count('booking_state'),0);
});
test('owner host is closed when disabled, cross-origin, non-owner or malformed',async t=>{
 const f=fixture(t);
 const req=(body=input,headers={})=>new Request(origin+'/secure-admin/excursions/manual',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 const host=(actor,ready=true)=>createManualExcursionHost({origin,authenticate:async()=>actor,service:f.service,isReady:()=>ready});
 assert.equal((await host(owner,false)(req(),{})).status,404);
 assert.equal((await host(owner)(req(input,{Origin:'https://elsewhere.test'}),{})).status,403);
 assert.equal((await host(rider)(req(),{})).status,401);
 assert.equal((await host(owner)(req({...input,actor:owner}),{})).status,400);
 assert.equal((await host(owner)(req(),{})).status,200);
});

test('production-ready coordinator still requires explicit complete gates and the configured owner',async t=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_OWNER_EMAIL:owner.id+'@example.test'};
 for(const name of ['EXCURSION_ADMIN_ENABLED','EXCURSION_SHARED_DISPATCH_READY','EXCURSION_STANDARD_BOOKINGS_READY','EXCURSION_LEGACY_BOOKINGS_FENCED','EXCURSION_TRANSACTIONAL_PROFILE_READY','EXCURSION_LEGACY_PROFILE_FENCED','EXCURSION_GENERAL_REQUEST_ENABLED','EXCURSION_OWNER_REVIEW_READY','EXCURSION_OPERATIONAL_TIMING_ENABLED','EXCURSION_LIVE_PAYMENT_ENABLED','EXCURSION_LIVE_PAYMENTS_READY','EXCURSION_STANDARD_MANUAL_READY','EXCURSION_MANUAL_OWNER_ENABLED','EXCURSION_MANUAL_OWNER_READY'])env[name]='true';
 const f=fixture(t,{env}),configured={role:'owner',id:env.EXCURSION_OWNER_EMAIL};
 await assert.rejects(f.service(owner,input),/Manual excursion unavailable/);
 const paused=fixture(t,{env:{...env,EXCURSION_MANUAL_OWNER_READY:'false'}});
 await assert.rejects(paused.service(configured,input),/Manual excursion unavailable/);
 const res=await f.service(configured,input);assert.equal(res.status,'requested');
 assert.equal(f.count('booking_state'),1);assert.equal(f.count('payment_references'),0);
});

test('interrupted owner request recovery returns original booking or fences an uncreated request before replacement',async t=>{
 const f=fixture(t),r=await f.service(owner,input);
 assert.deepEqual(await f.service(owner,{action:'recover',requestId:input.requestId}),r);
 assert.deepEqual(await f.service(owner,{action:'recover',requestId:'lost'}),{status:'closed_uncreated'});
 assert.deepEqual(await f.service(owner,{...input,requestId:'lost'}),{status:'conflict'});
 assert.equal(f.count('booking_state'),1);
 assert.equal(f.count('owner_excursion_closed_attempts'),1);
 assert.equal((await f.service(owner,{...input,requestId:'new'})).status,'requested');
});
test('same-tab recovery stores only opaque request ID and no rider data',async()=>{
 const {createManualExcursionClient}=await import('./manual-excursion-client.mjs');
 const entries=new Map(),recoveryStore={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
 const quote={...input.estimate,reservationCents:6000,hourlyCents:6000,estimatedAfterReservationCents:6000};
 const first=createManualExcursionClient({randomId:()=>input.requestId,recoveryStore,fetcher:async(_p,init)=>{const b=JSON.parse(init.body);if(b.action==='quote')return Response.json({status:'quote',estimate:quote});throw Error('network lost')}});
 first.setDraft(draft);await first.refreshQuote();first.acceptConsent('written');await assert.rejects(first.submit());
 assert.deepEqual([...entries.values()],['one']);
 const restored=createManualExcursionClient({recoveryStore,fetcher:async(_p,init)=>{assert.deepEqual(JSON.parse(init.body),{action:'recover',requestId:'one'});return Response.json({status:'closed_uncreated'})}});
 assert.equal(restored.view().needsRecovery,true);assert.equal((await restored.retry()).status,'closed_uncreated');assert.equal(restored.view().needsRecovery,false);assert.equal(entries.size,0);
});
test('manual quote reports verified pickup positioning without inventing an ETA or creating a booking',async t=>{
 const {service,count}=fixture(t,{pricing:{highDemand:false,pickupFeeCents:1000,pickupTravelMinutes:17,venueLabel:'Custom itinerary'}});
 const q=await service(owner,{action:'quote',draft:{...draft,phone:''}});
 assert.equal(q.status,'quote');assert.equal(q.estimate.pickupTravelMinutes,17);assert.equal(q.estimate.reservationCents,6000);assert.equal(q.estimate.estimatedTotalCents,13000);
 assert.equal(count('booking_state'),0);
});
