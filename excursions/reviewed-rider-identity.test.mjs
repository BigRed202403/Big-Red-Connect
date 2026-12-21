import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ReviewedRiderIdentityRegistry,createReviewedRiderIdentityService,createReviewedRiderSessionGuard,createLegacyIdentityReview} from './reviewed-rider-identity.mjs';
import {profileSnapshotDigest} from './private-profile-migration.mjs';
import {createVerifiedPhoneLogin} from './verified-phone-login.mjs';
import {PhoneVerificationChallenges} from './phone-verification-challenges.mjs';
import {PhoneVerificationRateLimiter} from './phone-verification-rate-limiter.mjs';
import {createRiderSessions} from './rider-session.mjs';
import {createRiderNotificationIdentityHost} from './rider-notification-identity.mjs';
const origin='https://fixture.example',path='/secure-admin/rider-identity-review',phone='+14055550123',other='+14055550124',a='rider-fixture-a',b='rider-fixture-b';
const secret=new Uint8Array(32).fill(21);
function request(opts={}){return new Request((opts.origin??origin)+(opts.path??path),{method:opts.method??'POST',headers:{Origin:opts.headerOrigin??origin,'X-Role':'owner'}})}
async function fixture(t,role='owner'){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const registry=new ReviewedRiderIdentityRegistry({storage});
 const profiles=new Map([[a,{riderId:a,phone:'4055550123',homeAddress:'synthetic'}],[b,{riderId:b,phone:other}]]);
 const identities=await createReviewedRiderIdentityService({environment:'staging',origin,phoneKeySecret:secret,registry,authenticateOwner:async()=>role?{id:'fixture-operator',role}:null,loadExistingProfile:async id=>profiles.get(id)??null});
 const approve=(id=a,p=phone,contactVerified=true,req=request())=>identities.approveExisting(req,{riderId:id,verifiedContactPhone:p,contactVerified});
 return {db,storage,registry,profiles,identities,approve};
}
test('unreviewed legacy phone records cannot claim an account even when phone is known',async t=>{
 const f=await fixture(t);
 assert.equal(await f.identities.resolveExistingRider(phone),null);
 assert.equal(await f.identities.resolveExistingRider(other),null);
 assert.equal(await f.identities.validateRiderSession({id:a,role:'rider'}),null);
});
test('verified owner-reviewed mapping preserves existing canonical ID and stores no raw phone or profile data',async t=>{
 const f=await fixture(t);
 assert.deepEqual(await f.approve(),{status:'approved'});
 assert.deepEqual(await f.approve(a,'(405) 555-0123'),{status:'approved'});
 assert.deepEqual(await f.identities.resolveExistingRider(phone),{riderId:a,phone});
 const rows=f.db.prepare('SELECT * FROM reviewed_rider_identities').all();assert.equal(rows.length,1);
 const raw=JSON.stringify(rows);assert.ok(!raw.includes('4055550123')&&!raw.includes('synthetic'));assert.match(rows[0].phone_key,/^[a-f0-9]{64}$/);
 assert.equal((await f.registry.fetch()).status,404);
});
test('approval rejects forged roles, cross-origin or wrong methods, unverified contact, missing and mismatched profiles',async t=>{
 const f=await fixture(t);
 for(const opts of [{method:'GET'},{origin:'https://wrong.example'},{headerOrigin:'https://wrong.example'},{path:path+'?target=other'}])await assert.rejects(f.approve(a,phone,true,request(opts)));
 await assert.rejects(f.approve(a,phone,false));
 await assert.rejects(f.approve(a,other));
 await assert.rejects(f.approve('rider-missing',phone));
 const nonOwner=await fixture(t,'rider');await assert.rejects(nonOwner.approve());
 const noActor=await fixture(t,null);await assert.rejects(noActor.approve());
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM reviewed_rider_identities').get().n,0);
});
test('duplicate phone claim quarantines both IDs and refuses to create or transfer records',async t=>{
 const f=await fixture(t);await f.approve();
 f.profiles.set(b,{riderId:b,phone});
 assert.deepEqual(await f.approve(b,phone),{status:'review_required'});
 assert.equal(await f.identities.resolveExistingRider(phone),null);
 assert.equal(await f.identities.validateRiderSession({id:a,role:'rider'}),null);
 f.profiles.set(b,{riderId:b,phone:other});
 assert.deepEqual(await f.approve(b,other),{status:'review_required'});
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM reviewed_rider_identities').get().n,1);
});
test('number change or inconsistent canonical profile denies active verified rider session without auto-rebinding',async t=>{
 const f=await fixture(t);await f.approve();
 assert.deepEqual(await f.identities.validateRiderSession({id:a,role:'rider'}),{id:a,role:'rider'});
 f.profiles.set(a,{riderId:a,phone:other});
 assert.equal(await f.identities.validateRiderSession({id:a,role:'rider'}),null);
 assert.equal(await f.identities.resolveExistingRider(phone),null);
 assert.equal(await f.identities.resolveExistingRider(other),null);
 assert.deepEqual(await f.approve(a,other),{status:'review_required'});
 f.profiles.set(a,{riderId:a,phone});assert.equal(await f.identities.resolveExistingRider(phone),null);
});
test('two concurrent candidate registrations cannot transfer a phone or create duplicate owners',async t=>{
 const f=await fixture(t);f.profiles.set(b,{riderId:b,phone});
 const results=await Promise.all([f.approve(a,phone),f.approve(b,phone)]);
 assert.equal(results.filter(x=>x.status==='approved').length,1);
 assert.equal(results.filter(x=>x.status==='review_required').length,1);
 assert.equal(await f.identities.resolveExistingRider(phone),null);
});
test('synthetic verified phone login -> existing rider session -> existing OneSignal alias; identity drift denies subsequent access',async t=>{
 const f=await fixture(t);await f.approve();
 const challenges=new PhoneVerificationChallenges({storage:f.storage}),limiter=new PhoneVerificationRateLimiter({storage:f.storage});
 const login=await createVerifiedPhoneLogin({phoneKeySecret:secret,challenges,limiter,now:()=>5000,provider:{async start({phone}){return {phone,reference:'fixture-provider-reference',status:'pending'}},async check({reference,phone,code}){return {reference,phone,status:code==='123456'?'approved':'pending'}}},resolveExistingRider:f.identities.resolveExistingRider});
 const records=new Map(),sessions=createRiderSessions({origin,now:()=>5000,store:{async create(k,v){records.set(k,v)},async get(k){return records.get(k)},async delete(k){records.delete(k)}},consumeVerifiedProof:login.consumeVerifiedProof});
 const {challenge}=await login.begin({phone},'c'.repeat(64));
 const {setCookie}=await sessions.issue({phone,challenge,code:'123456',riderId:b});
 const guard=createReviewedRiderSessionGuard({sessions,identities:f.identities});
 const host=createRiderNotificationIdentityHost({sessions:guard,origin});
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_VERIFIED_NOTIFICATION_IDENTITY_ENABLED:'true'};
 const req=new Request(origin+'/secure-rider/notification-identity',{headers:{Cookie:setCookie.split(';')[0]}});
 let result=await host(req,env);assert.equal(result.status,200);assert.deepEqual(await result.json(),{externalId:a});
 f.profiles.set(a,{riderId:a,phone:other});
 result=await host(req,env);assert.equal(result.status,401);
 assert.equal(await guard.authenticate(req),null);
});

test('precutover roster is masked and attestation grants no login until exact migrated profile matches',async t=>{
 const f=await fixture(t),source=[...f.profiles.values()].map(p=>({...p})),migrated=new Map();
 const readSnapshot=async()=>({complete:true,digest:await profileSnapshotDigest(source),records:source});
 const review=await createLegacyIdentityReview({registry:f.registry,phoneKeySecret:secret,readSnapshot,loadMigratedProfile:async id=>migrated.get(id)??null});
 const {rows}=await review.list();assert.equal(rows.length,2);assert.equal(rows[0].phoneLast4,'0123');assert.doesNotMatch(JSON.stringify(rows),/4055550123|synthetic|homeAddress/);
 const input={riderId:a,profileDigest:rows[0].profileDigest,verifiedContactPhone:phone,contactVerified:true};
 assert.equal((await review.stage({...input,verifiedContactPhone:other})).status,'review_required');
 assert.equal((await review.stage({...input,contactVerified:false})).status,'review_required');
 assert.equal((await review.stage({...input,profileDigest:'a'.repeat(64)})).status,'review_required');
 assert.equal((await review.stage(input)).status,'staged');
 assert.equal((await review.list()).rows[0].staged,true);
 assert.equal(await f.identities.resolveExistingRider(phone),null);
 const digest=(await readSnapshot()).digest;
 assert.deepEqual(await review.apply(digest),{approved:0,pending:2});
 migrated.set(a,{...source[0],homeAddress:'changed'});
 assert.deepEqual(await review.apply(digest),{approved:0,pending:2});
 migrated.set(a,{...source[0]});
 assert.deepEqual(await review.apply(digest),{approved:1,pending:1});
 assert.deepEqual(await f.identities.resolveExistingRider(phone),{riderId:a,phone});
 assert.deepEqual(await review.apply(digest),{approved:1,pending:1});
 assert.equal(await f.identities.resolveExistingRider(other),null);
});
test('precutover review is invalidated by changed source and incomplete snapshots',async t=>{
 const f=await fixture(t),source=[...f.profiles.values()].map(p=>({...p})),migrated=new Map();
 const readSnapshot=async()=>({complete:true,digest:await profileSnapshotDigest(source),records:source});
 const review=await createLegacyIdentityReview({registry:f.registry,phoneKeySecret:secret,readSnapshot,loadMigratedProfile:async id=>migrated.get(id)??null});
 const {rows}=await review.list(),old=(await readSnapshot()).digest;
 const input={riderId:a,profileDigest:rows[0].profileDigest,verifiedContactPhone:phone,contactVerified:true};
 assert.equal((await review.stage(input)).status,'staged');
 source[0].homeAddress='new';migrated.set(a,{...source[0]});
 assert.equal((await review.list()).rows[0].staged,false);
 assert.equal((await review.stage(input)).status,'review_required');
 await assert.rejects(review.apply(old));
 assert.deepEqual(await review.apply((await readSnapshot()).digest),{approved:0,pending:2});
 const broken=await createLegacyIdentityReview({registry:f.registry,phoneKeySecret:secret,readSnapshot:async()=>({complete:false}),loadMigratedProfile:async()=>null});
 await assert.rejects(broken.list());
});
