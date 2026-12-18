import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiderSessionHost} from './rider-session-host.mjs';
import {createRiderSessions} from './rider-session.mjs';
import {createIdentityProofs} from './rider-identity-proof.mjs';
const origin='https://test.example',env={EXCURSION_RIDER_ENABLED:'true'};
async function fixture(){
 const p=new Map(),s=new Map();let used=false;
 const proofs=createIdentityProofs({store:{async create(k,v){p.set(k,v)},async consume(k,t){const v=p.get(k);p.delete(k);return v?.expiresAt>t?v:null}},resolveVerifiedIdentity:async e=>{if(e!=='trusted'||used)return null;used=true;return {riderId:'rider-a'}}});
 const sessions=createRiderSessions({origin,consumeVerifiedProof:proofs.consume,store:{async create(k,v){s.set(k,v)},async get(k){return s.get(k)},async delete(k){s.delete(k)}}});
 const proof=await proofs.issue('trusted'),host=createRiderSessionHost({sessions,origin});
 const req=(body={proof},opts={})=>new Request((opts.url||origin+'/secure-rider/session'),{method:opts.method||'POST',headers:{Origin:opts.from??origin,'Content-Type':opts.type||'application/json',...(opts.cookie?{Cookie:opts.cookie}:{})},...((opts.method||'POST')==='POST'?{body:JSON.stringify(body)}:{})});
 return {proof,host,req,sessions};
}
test('same-origin proof exchange creates cookie once and logout revokes session',async()=>{
 const f=await fixture(),r=await f.host(f.req(),env);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(await r.json(),{ok:true});
 const cookie=r.headers.get('set-cookie').split(';')[0];assert.match(r.headers.get('set-cookie'),/Secure; HttpOnly; SameSite=Strict/);
 assert.deepEqual(await f.sessions.authenticate(new Request(origin,{headers:{Cookie:cookie}})),{id:'rider-a',role:'rider'});
 assert.equal((await f.host(f.req(),env)).status,401);
 const out=await f.host(f.req({}, {url:origin+'/secure-rider/logout',cookie}),env);assert.equal(out.status,200);assert.match(out.headers.get('set-cookie'),/Max-Age=0/);assert.equal(await f.sessions.authenticate(new Request(origin,{headers:{Cookie:cookie}})),null);
});
test('session exchange rejects cross-origin, disabled feature, query strings and wrong method without consuming proof',async()=>{
 const f=await fixture();assert.equal((await f.host(f.req(undefined,{from:'https://evil.example'}),env)).status,403);
 assert.equal((await f.host(f.req(),{})).status,404);assert.equal((await f.host(f.req(undefined,{url:origin+'/secure-rider/session?proof=x'}),env)).status,404);
 assert.equal((await f.host(f.req(undefined,{method:'GET'}),env)).status,405);
 assert.equal((await f.host(f.req(undefined,{type:'text/plain'}),env)).status,415);assert.equal((await f.host(f.req(),env)).status,200);
});
test('session exchange rejects extra identity claims and oversized input without consuming proof',async()=>{
 const f=await fixture();assert.equal((await f.host(f.req({proof:f.proof,riderId:'victim'}),env)).status,400);
 assert.equal((await f.host(f.req({proof:'a'.repeat(2000)}),env)).status,400);assert.equal((await f.host(f.req(),env)).status,200);
});
