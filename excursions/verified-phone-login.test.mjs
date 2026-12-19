import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PhoneVerificationChallenges} from './phone-verification-challenges.mjs';
import {createVerifiedPhoneLogin,normalizeRiderPhone} from './verified-phone-login.mjs';
import {createRiderSessions} from './rider-session.mjs';
const phone='+14055550123',other='+14055550124',riderId='rider-fixture-existing',clientKey='c'.repeat(64);
const key=new Uint8Array(32).fill(17);
async function fixture(t,opts={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const challenges=new PhoneVerificationChallenges({storage});
 let now=10000,starts=0,checks=0,lookups=0;
 const provider={async start({phone}){starts++;return opts.start?opts.start({phone,starts}):{status:'pending',phone,reference:'fixture-'+starts}},async check(input){checks++;return opts.check?opts.check(input):{reference:input.reference,phone:input.phone,status:input.code==='123456'?'approved':'pending'}}};
 const limiter={async reserve(input){assert.match(input.phoneKey,/^[a-f0-9]{64}$/);assert.equal(input.clientKey,clientKey);return opts.allow!==false}};
 const login=await createVerifiedPhoneLogin({provider,challenges,limiter,phoneKeySecret:key,now:()=>now,ttlMs:1000,async resolveExistingRider(p){lookups++;return opts.resolve?opts.resolve(p):{riderId,phone:p}}});
 return {db,challenges,login,begin:async(p=phone)=>(await login.begin({phone:p},clientKey)).challenge,advance:()=>now+=1000,counts:()=>({starts,checks,lookups})};
}
test('normalize existing US phone formats to a single canonical number',()=>{
 for(const input of ['4055550123','1 (405) 555-0123','+1 405-555-0123',phone])assert.equal(normalizeRiderPhone(input),phone);
 for(const input of [null,'4055550123 ext 2','+44 1234567890','40555501234','0000000000'])assert.equal(normalizeRiderPhone(input),null);
});
test('verified phone reuses the existing rider ID through existing session primitive; no raw phone or code in challenge rows',async t=>{
 const f=await fixture(t);const challenge=await f.begin('4055550123');
 assert.deepEqual(f.counts(),{starts:1,checks:0,lookups:0});
 const before=JSON.stringify(f.db.prepare('SELECT * FROM phone_verification_challenges').all());
 assert.ok(!before.includes('4055550123')&&!before.includes(challenge)&&!before.includes('123456'));
 const records=new Map(),origin='https://fixture.example';
 const sessions=createRiderSessions({origin,store:{async create(k,v){records.set(k,v)},async get(k){return records.get(k)},async delete(k){records.delete(k)}},consumeVerifiedProof:f.login.consumeVerifiedProof});
 const result=await sessions.issue({challenge,phone,code:'123456',riderId:'rider-forged'});
 const request=new Request(origin,{headers:{Cookie:result.setCookie.split(';')[0]}});
 assert.deepEqual(await sessions.authenticate(request),{id:riderId,role:'rider'});
 assert.equal(await f.login.consumeVerifiedProof({challenge,phone,code:'123456'}),null);
 assert.equal(f.counts().lookups,1);
});
test('altered phone, missing client key, rate denial and malformed code never bypass verification',async t=>{
 const f=await fixture(t),challenge=await f.begin();
 assert.equal(await f.login.consumeVerifiedProof({challenge,phone:other,code:'123456'}),null);
 assert.equal(await f.login.consumeVerifiedProof({challenge,phone,code:'abc'}),null);
 await assert.rejects(f.login.begin({phone},'client-forged'));
 const blocked=await fixture(t,{allow:false});
 await assert.rejects(blocked.begin());assert.equal(blocked.counts().starts,0);assert.equal(f.counts().checks,0);
});
test('wrong code permits bounded retry, max five attempts and expiry close the path',async t=>{
 const f=await fixture(t),challenge=await f.begin();
 for(let i=0;i<5;i++)assert.equal(await f.login.consumeVerifiedProof({challenge,phone,code:'000000'}),null);
 assert.equal(await f.login.consumeVerifiedProof({challenge,phone,code:'123456'}),null);assert.equal(f.counts().checks,5);
 const later=await f.begin();f.advance();assert.equal(await f.login.consumeVerifiedProof({challenge:later,phone,code:'123456'}),null);
 await f.challenges.pruneExpired(11000);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM phone_verification_challenges').get().n,0);
});
test('concurrent approval permits only one provider check and canonical resolution',async t=>{
 const f=await fixture(t),challenge=await f.begin();
 const outcomes=await Promise.all(Array.from({length:8},()=>f.login.consumeVerifiedProof({challenge,phone,code:'123456'})));
 assert.equal(outcomes.filter(Boolean).length,1);assert.equal(f.counts().checks,1);assert.equal(f.counts().lookups,1);
});
test('provider mismatch, timeout, missing or inconsistent existing profile all fail closed',async t=>{
 for(const opts of [
  {check:async()=>({status:'approved',phone:other,reference:'fixture-1'})},
  {check:async()=>({status:'approved',phone,reference:'wrong-ref'})},
  {check:async()=>{throw Error('provider unavailable')}},
  {resolve:()=>null},
  {resolve:()=>({riderId,phone:other})}
 ]){
  const f=await fixture(t,opts),challenge=await f.begin();
  assert.equal(await f.login.consumeVerifiedProof({challenge,phone,code:'123456'}),null);
  assert.equal(await f.login.consumeVerifiedProof({challenge,phone,code:'123456'}),null);
  assert.equal(f.counts().checks,1);
 }
});
test('provider reference can never authorize two challenges or be substituted by caller',async t=>{
 const f=await fixture(t,{start:({phone})=>({status:'pending',phone,reference:'same-provider-ref'})});
 const challenge=await f.begin();await assert.rejects(f.begin());
 assert.deepEqual(await f.login.consumeVerifiedProof({challenge,phone,code:'123456',reference:'fake',riderId:'rider-fake'}),{riderId});
 assert.equal((await f.challenges.fetch()).status,404);
});
