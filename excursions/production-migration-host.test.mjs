import test from 'node:test';import assert from 'node:assert/strict';import {readPrivateProfileSnapshot,seedVerifiedProfiles} from './private-profile-migration.mjs';import {readPrivateStandardBookingSnapshot} from './standard-booking-migration.mjs';import {runProductionMigration,createProductionMigrationHost} from './production-migration-host.mjs';
const owner={role:'owner',id:'owner@example.test'},now=1000000,origin='https://example.test';
const profiles=[{riderId:'rider-a',phone:'4055550100',name:'Example',notes:'private'}],bookings=[{id:'closed',status:'COMPLETED',rider:{riderId:'rider-a',phone:'4055550100'}}];
function kv(prefix,records,key){
 const rows=new Map(records.map(v=>[prefix+v[key],JSON.stringify(v)]));
 return {list:async()=>({keys:[...rows.keys()].map(name=>({name})),list_complete:true}),get:async keys=>Array.isArray(keys)?new Map(keys.map(k=>[k,rows.get(k)])):rows.get(keys)};
}
async function fixture(){
 const stored=new Map();let calls=0;
 const profileKV=kv('profile:',profiles,'riderId'),bookingKV=kv('booking:',bookings,'id');
 const p=await readPrivateProfileSnapshot(profileKV,{bulk:true}),b=await readPrivateStandardBookingSnapshot(bookingKV,{bulk:true});
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_MIGRATION_ENABLED:'true',EXCURSION_MIGRATION_EXECUTE_ENABLED:'true',EXCURSION_STANDARD_MIGRATION_ENABLED:'true',EXCURSION_OWNER_EMAIL:owner.id,EXCURSION_LEGACY_BOOKINGS_FENCED:'true',EXCURSION_LEGACY_PROFILE_FENCED:'true',EXCURSION_MIGRATION_DRAINED_MS:String(now-120000),EXCURSION_MIGRATION_FENCE_REFERENCE:'verified-test-deployment',EXCURSION_MIGRATION_BOOKING_DIGEST:b.digest,EXCURSION_MIGRATION_PROFILE_DIGEST:p.digest,LEGACY_PROFILE_SOURCE:profileKV,LEGACY_BOOKINGS_SOURCE:bookingKV,RIDER_PROFILE_PRIVATE:{getByName:id=>({read:async()=>stored.get(id)??null,seed:async(_,v)=>{stored.set(id,v);return {ok:true}}})}};
 const expected={profileDigest:p.digest,bookingDigest:b.digest};
 const run=(action,patch={},extra={})=>runProductionMigration({env:{...env,...patch},actor:owner,action,expected,now:()=>now,commitBookings:async(a,plan)=>{calls++;assert.equal(plan.records[0].owner,null);assert.equal(plan.records[0].record.rider.riderId,null);return {status:calls===1?'imported':'already-imported',records:1,accepted:0}},...extra});
 return {run,env,stored,calls:()=>calls};
}
test('private previews disclose counts and digests only, execution refuses unfenced or changed source',async()=>{
 const f=await fixture(),preview=await f.run('preview');assert.equal(preview.status,'preview');assert.equal(preview.bookings,1);assert.doesNotMatch(JSON.stringify(preview),/4055550100|rider-a|private/);
 for(const patch of [{EXCURSION_LEGACY_BOOKINGS_FENCED:'false'},{EXCURSION_MIGRATION_DRAINED_MS:String(now)},{EXCURSION_MIGRATION_PROFILE_DIGEST:'a'.repeat(64)},{EXCURSION_TRANSACTIONAL_PROFILE_READY:'true'}])assert.notEqual((await f.run('execute',patch)).status,'migrated');
 assert.equal(f.stored.size,0);assert.equal(f.calls(),0);
 assert.equal((await f.run('execute',{}, {expected:{}})).status,'review_required');
});
test('migration seeds profiles without login approval and imports closed history only; replay never overwrites',async()=>{
 const f=await fixture();assert.deepEqual(await f.run('execute'),{status:'migrated',profiles:1,bookings:1,driverOnlyHistory:1});
 assert.deepEqual(await f.run('execute'),{status:'migrated',profiles:1,bookings:1,driverOnlyHistory:1});assert.equal(f.stored.size,1);
 f.stored.set('rider-a',{...profiles[0],name:'Changed'});assert.equal((await f.run('execute')).status,'review_required');assert.equal(f.calls(),2);
});
test('duplicate phone and active ride stop migration; owner endpoint rejects forged identity and body',async()=>{
 await assert.rejects(readPrivateProfileSnapshot(kv('profile:',[...profiles,{...profiles[0],riderId:'rider-b'}],'riderId'),{bulk:true}));
 const f=await fixture();const active=await readPrivateStandardBookingSnapshot(kv('booking:',[{...bookings[0],status:'REQUESTED'}],'id'),{bulk:true});
 assert.equal((await f.run('execute',{}, {readBookings:async()=>active})).status,'review_required');assert.equal(f.stored.size,0);
 const host=createProductionMigrationHost({origin,authenticate:async()=>null,execute:()=>assert.fail()});
 const r=new Request(origin+'/secure-admin/migration',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'preview'})});
 assert.equal((await host(r,f.env)).status,401);
});

test('owner GET preview is read-only and execute is separately disabled',async()=>{
 const f=await fixture(),env={...f.env,EXCURSION_MIGRATION_EXECUTE_ENABLED:'false'},path=origin+'/secure-admin/migration';
 let calls=0;const host=createProductionMigrationHost({origin,authenticate:async()=>owner,execute:async()=>{calls++;return {status:'preview'}}});
 const page=await host(new Request(path),env);assert.equal(page.status,200);assert.match(page.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);const html=await page.text();assert.match(html,/Check migration inventory/);assert.doesNotMatch(html,/action:'execute'/);
 const req=new Request(path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'execute',profileDigest:'a'.repeat(64),bookingDigest:'b'.repeat(64)})});
 assert.equal((await host(req,env)).status,404);assert.equal(calls,0);assert.equal((await f.run('execute',{EXCURSION_MIGRATION_EXECUTE_ENABLED:'false'})).status,'unavailable');
});

test('cross-site mobile navigation permits only authenticated read-only page access',async()=>{
 const f=await fixture(),path=origin+'/secure-admin/migration',headers={'Sec-Fetch-Site':'cross-site'};
 let calls=0;const make=actor=>createProductionMigrationHost({origin,authenticate:async()=>actor,execute:async()=>{calls++;return {status:'preview'}}});
 const host=make(owner);
 for(const url of [path,path+'?from=app',path+'/']){
  assert.equal((await host(new Request(url,{headers}),f.env)).status,200);
  assert.equal((await make(null)(new Request(url,{headers}),f.env)).status,401);
 }
 for(const [url,h] of [[path,headers],[path+'?from=app',{}],[path+'/',{}]]){
  const req=new Request(url,{method:'POST',headers:{...h,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'preview'})});
  assert.equal((await host(req,f.env)).status,404);
 }
 assert.equal(calls,0);
});

test('unfenced rehearsal validates actual conversion but cannot seed or commit',async()=>{
 const f=await fixture();const r=await f.run('rehearse',{EXCURSION_LEGACY_BOOKINGS_FENCED:'false',EXCURSION_LEGACY_PROFILE_FENCED:'false',EXCURSION_MIGRATION_EXECUTE_ENABLED:'false'});
 assert.equal(r.status,'rehearsed');assert.equal(r.records,1);assert.equal(r.driverOnlyHistory,1);assert.equal(r.profiles,1);assert.equal(f.stored.size,0);assert.equal(f.calls(),0);assert.doesNotMatch(JSON.stringify(r),/4055550100|rider-a|private/);
 const active=await readPrivateStandardBookingSnapshot(kv('booking:',[{id:'pending',status:'REQUESTED'}],'id'));assert.equal((await f.run('rehearse',{}, {readBookings:async()=>active})).status,'review_required');
 const host=createProductionMigrationHost({origin,authenticate:async()=>owner,execute:(actor,b)=>f.run(b.action,{EXCURSION_MIGRATION_EXECUTE_ENABLED:'false'})});
 const req=new Request(origin+'/secure-admin/migration',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'rehearse'})});
 assert.equal((await host(req,f.env)).status,200);assert.equal(f.stored.size,0);
});

test('identity review is owner-only, same-origin, bounded and not usable during execution',async()=>{
 const f=await fixture(),env={...f.env,EXCURSION_MIGRATION_EXECUTE_ENABLED:'false'},path=origin+'/secure-admin/migration';let calls=0;
 const make=actor=>createProductionMigrationHost({origin,authenticate:async()=>actor,execute:async()=>assert.fail('unexpected transfer'),identityReview:async(a,b)=>{calls++;return {status:b.action==='identity_list'?'identity_list':'staged',rows:[]}}});
 const req=(b,site=origin)=>new Request(path,{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify(b)});
 const list={action:'identity_list'},review={action:'identity_attest',riderId:'rider-a',profileDigest:'a'.repeat(64),verifiedContactPhone:'4055550100',contactVerified:true};
 assert.equal((await make(null)(req(list),env)).status,401);
 assert.equal((await make(owner)(req(list,'https://evil.test'),env)).status,403);
 assert.equal((await make(owner)(req({...review,contactVerified:false}),env)).status,400);
 assert.equal((await make(owner)(req({...review,extra:true}),env)).status,400);
 assert.equal((await make(owner)(req(list),f.env)).status,404);
 assert.equal((await make(owner)(req({action:'identity_apply',profileDigest:'a'.repeat(64)}),env)).status,400);
 assert.equal(calls,0);
 assert.equal((await make(owner)(req(list),env)).status,200);
 assert.equal((await make(owner)(req(review),env)).status,200);
 assert.equal(calls,2);
 const page=await make(owner)(new Request(path),env),html=await page.text();assert.match(html,/Review existing riders/);assert.match(html,/Independently verified phone/);
 assert.doesNotThrow(()=>new Function(html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1]));
});
test('promotion follows verified profile seeds and booking import; returns reviewed and pending counts',async()=>{
 const f=await fixture();let applied=0;
 const res=await f.run('execute',{}, {applyIdentityReviews:async(a,digest)=>{assert.equal(a.id,owner.id);assert.equal(digest,f.env.EXCURSION_MIGRATION_PROFILE_DIGEST);assert.equal(f.stored.size,1);assert.equal(f.calls(),1);applied++;return {status:'identity_applied',approved:1,pending:0}}});
 assert.equal(applied,1);assert.equal(res.status,'migrated');assert.equal(res.reviewedIdentities,1);assert.equal(res.pendingIdentities,0);
});

test('transfer controls require current fence evidence and remain unavailable with payment or notification enabled',async()=>{
 const f=await fixture(),path=origin+'/secure-admin/migration',env={...f.env,EXCURSION_MIGRATION_DRAINED_MS:String(Date.now()-180000)};let calls=0;
 const host=createProductionMigrationHost({origin,authenticate:async()=>owner,execute:async()=>{calls++;return {status:'migrated'}}});
 const post=()=>new Request(path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'execute',profileDigest:env.EXCURSION_MIGRATION_PROFILE_DIGEST,bookingDigest:env.EXCURSION_MIGRATION_BOOKING_DIGEST})});
 for(const patch of [{EXCURSION_LEGACY_BOOKINGS_FENCED:'false'},{EXCURSION_MIGRATION_DRAINED_MS:String(Date.now())},{EXCURSION_LIVE_PAYMENT_ENABLED:'true'},{EXCURSION_NOTIFICATIONS_ENABLED:'true'}]){const e={...env,...patch};assert.doesNotMatch(await (await host(new Request(path),e)).text(),/Import verified snapshot/);assert.equal((await host(post(),e)).status,404)}
 assert.equal(calls,0);const html=await (await host(new Request(path),env)).text();assert.match(html,/Import verified snapshot/);assert.match(html,/id="transfer" type="button" disabled/);assert.doesNotThrow(()=>new Function(html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1]));assert.equal((await host(post(),env)).status,200);assert.equal(calls,1);
});
