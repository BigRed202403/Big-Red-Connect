import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiderNotificationIdentityHost} from './rider-notification-identity.mjs';
import {createRiderSessions} from './rider-session.mjs';
const origin='https://fixture.example';
const path='/secure-rider/notification-identity';
const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_VERIFIED_NOTIFICATION_IDENTITY_ENABLED:'true'};
const alice='rider-fixture-alice',bob='rider-fixture-bob';
function fixture(){
 const records=new Map(),proofs=new Map([['proof-alice',alice],['proof-bob',bob]]);let time=10000;
 const sessions=createRiderSessions({origin,ttlMs:1000,now:()=>time,store:{
  async create(k,v){records.set(k,v)},async get(k){return records.get(k)},async delete(k){records.delete(k)}
 },async consumeVerifiedProof(p){const riderId=proofs.get(p);proofs.delete(p);return riderId?{riderId}:null}});
 const host=createRiderNotificationIdentityHost({sessions,origin});
 const login=async proof=>(await sessions.issue(proof)).setCookie.split(';')[0];
 const req=(cookie,opts={})=>new Request((opts.origin??origin)+(opts.path??path),{method:opts.method??'GET',headers:{...(cookie?{Cookie:cookie}:{}),...opts.headers}});
 return {sessions,host,login,req,advance:()=>{time+=1000}};
}
test('notification alias derives exclusively from the authenticated existing rider ID',async()=>{
 const f=fixture(),a=await f.login('proof-alice'),b=await f.login('proof-bob');
 for(const [cookie,expected] of [[a,alice],[b,bob]]){
  const response=await f.host(f.req(cookie,{headers:{'X-Rider-Id':'rider-forged'}}),env);
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{externalId:expected});
  assert.match(response.headers.get('Cache-Control'),/no-store/);assert.equal(response.headers.get('Access-Control-Allow-Origin'),null);
 }
});
test('no anonymous, forged, expired or revoked rider association',async()=>{
 const f=fixture(),a=await f.login('proof-alice'),b=await f.login('proof-bob');
 assert.equal((await f.host(f.req(null,{headers:{'X-Rider-Id':alice,'X-Role':'rider'}}),env)).status,401);
 await f.sessions.revoke(f.req(a,{method:'POST',headers:{Origin:origin}}));
 assert.equal((await f.host(f.req(a),env)).status,401);
 f.advance();assert.equal((await f.host(f.req(b),env)).status,401);
});
test('route denies query, cross-origin, method, production and missing feature gate',async()=>{
 const f=fixture(),a=await f.login('proof-alice');
 for(const opts of [{path:path+'?riderId='+bob},{origin:'https://other.example'}])assert.equal((await f.host(f.req(a,opts),env)).status,404);
 assert.equal((await f.host(f.req(a,{method:'POST'}),env)).status,405);
 for(const headers of [{Origin:'https://other.example'},{'Sec-Fetch-Site':'cross-site'}])assert.equal((await f.host(f.req(a,{headers}),env)).status,403);
 for(const scope of [{},{...env,EXCURSION_ENVIRONMENT:'production'},{...env,EXCURSION_VERIFIED_NOTIFICATION_IDENTITY_ENABLED:'false'}])assert.equal((await f.host(f.req(a),scope)).status,404);
});
test('trusted session dependency fails closed for non-rider roles, malformed aliases and error',async()=>{
 for(const actor of [{role:'owner',id:alice},{role:'rider',id:'admin'},{role:'rider',id:'rider-'+ 'x'.repeat(123)},null]){
  const host=createRiderNotificationIdentityHost({origin,sessions:{authenticate:async()=>actor}});
  assert.equal((await host(new Request(origin+path),env)).status,401);
 }
 const host=createRiderNotificationIdentityHost({origin,sessions:{authenticate:async()=>{throw Error('internal')}}});
 assert.equal((await host(new Request(origin+path),env)).status,401);
 assert.throws(()=>createRiderNotificationIdentityHost({origin:'http://fixture.example',sessions:{authenticate(){}}}));
});
