import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {createStagingRiderAuth} from './staging-rider-auth.mjs';
const origin='https://staging.example';
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const coordinator=new BookingCoordinator({storage});
 let now=1000,actor={role:'owner',id:'operator'};
 const proofMaps=new Map(),sessionMaps=new Map();
 function namespace(maps){
  return {getByName(name){
   if(!maps.has(name))maps.set(name,new Map());
   const m=maps.get(name);
   return {async create(k,v){if(m.has(k))throw Error('duplicate');m.set(k,v)},async consume(k,t){const v=m.get(k);m.delete(k);return v?.expiresAt>t?v:null},async get(k){return m.get(k)??null},async delete(k){m.delete(k)}};
  }};
 }
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_RIDER_ENABLED:'true',RIDER_PROOFS:namespace(proofMaps),RIDER_SESSIONS:namespace(sessionMaps),RESERVATION_LOCK:{getByName(){return {fetch:(u,o)=>coordinator.fetch(new Request(u,o))}}}};
 const command={id:'ride',commandId:'create',action:'request',expectedRevision:0,input:{pickupMs:6000000,durationMinutes:60,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}};
 assert.equal(coordinator.executeForRider(command,{id:'alice',role:'rider'},now).ok,true);
 const host=createStagingRiderAuth({env,origin,now:()=>now,authenticateOwner:async()=>actor});
 const req=(path,body,opts={})=>new Request((opts.site||origin)+path,{method:body===undefined?'GET':'POST',headers:{Origin:opts.from||origin,'Content-Type':'application/json','X-Rider-Id':'alice','X-Role':'owner',...(opts.cookie?{Cookie:opts.cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const issue=(riderId='alice',verified=true)=>host.issueEnrollment(req('/secure-admin/rider-enrollment',{}),{riderId,contactVerified:verified});
 const login=proof=>host.fetch(req('/secure-rider/session',{proof}));
 const payment=cookie=>host.fetch(req('/secure-rider/payment?id=ride',undefined,{cookie}));
 return {host,env,req,issue,login,payment,proofMaps,sessionMaps,setActor:a=>actor=a,advance:ms=>now+=ms};
}
test('verified operator enrollment to authenticated owned payment through coordinator',async t=>{
 const f=fixture(t),token=await f.issue(),res=await f.login(token);
 assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'no-store');
 assert.match(res.headers.get('Set-Cookie'),/Secure; HttpOnly; SameSite=Strict/);
 const cookie=res.headers.get('Set-Cookie').split(';')[0],view=await f.payment(cookie);
 assert.equal(view.status,200);const data=await view.json();assert.equal(data.bookingId,'ride');assert.equal(Object.hasOwn(data,'riderId'),false);
 assert.equal(f.proofMaps.size,2);assert.equal([...f.proofMaps.values()].every(m=>m.size===0),true);
 assert.equal((await f.login(token)).status,401);
 assert.equal((await f.host.fetch(f.req('/secure-rider/logout',{}, {cookie}))).status,200);
 assert.equal((await f.payment(cookie)).status,401);
});
test('operator gate denies forged headers and unverified contact; no public issuance',async t=>{
 const f=fixture(t);await assert.rejects(f.issue('alice',false));f.setActor(null);await assert.rejects(f.issue());
 assert.equal((await f.host.fetch(f.req('/secure-admin/rider-enrollment',{riderId:'alice',contactVerified:true}))).status,404);
 assert.equal((await f.payment()).status,401);
});
test('other rider cannot read booking even with forged rider and owner headers',async t=>{
 const f=fixture(t),r=await f.login(await f.issue('bob'));assert.equal(r.status,200);
 assert.equal((await f.payment(r.headers.get('Set-Cookie').split(';')[0])).status,404);
});
test('only one concurrent enrollment redemption succeeds; expired credential denied',async t=>{
 const f=fixture(t),token=await f.issue(),responses=await Promise.all([f.login(token),f.login(token)]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,401]);
 const expired=await f.issue();f.advance(300000);assert.equal((await f.login(expired)).status,401);
});
test('disabled and non-staging configuration deny routes and private issuance',async t=>{
 const f=fixture(t),token=await f.issue();
 assert.equal((await f.host.fetch(f.req('/secure-rider/session',{proof:token},{from:'https://evil.example'}))).status,403);
 f.env.EXCURSION_ENVIRONMENT='production';assert.equal((await f.login(token)).status,404);await assert.rejects(f.issue());
 const disabled=createStagingRiderAuth({env:{EXCURSION_ENVIRONMENT:'staging',EXCURSION_RIDER_ENABLED:'false'}});
 assert.equal((await disabled.fetch(f.req('/secure-rider/session',{proof:token}))).status,404);await assert.rejects(disabled.issueEnrollment());
});
