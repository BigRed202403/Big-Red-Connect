import test from 'node:test';
import assert from 'node:assert/strict';
import {handleStagingAdmin} from './staging-admin-host.mjs';
const origin='https://staging.example',base='/secure-admin/rider-fixture';
test('fixture enrollment requires independent gate, real owner context, exact origin and empty body; public rider gate remains false',async()=>{
 const maps=new Map();
 const ns={getByName(name){if(!maps.has(name))maps.set(name,new Map());const m=maps.get(name);return {async create(k,v){m.set(k,v)},async consume(k,t){const v=m.get(k);m.delete(k);return v?.expiresAt>t?v:null},async get(k){return m.get(k)??null},async delete(k){m.delete(k)}}}};
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_ACCESS_AUD:'aud',EXCURSION_OWNER_EMAIL:'owner@example.test',RIDER_PROOFS:ns,RIDER_SESSIONS:ns,RESERVATION_LOCK:{getByName(){return {async fetch(u,o){const b=JSON.parse(o.body);assert.equal(b.id,'brc-owner-sandbox-excursion-v1');assert.equal(b.actor.id,'brc-owner-sandbox-rider-v1');return new Response(null,{status:404})}}}}};
 const ctx={access:{aud:'aud',getIdentity:async()=>({email:'owner@example.test'})}};
 const req=(a,body,from=origin,cookie)=>new Request(origin+base+'/'+a,{method:a==='payment'?'GET':'POST',headers:{Origin:from,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const call=(a,body,from,cookie)=>handleStagingAdmin(req(a,body,from,cookie),env,ctx);
 assert.equal((await handleStagingAdmin(req('enroll'),{...env,EXCURSION_RIDER_FIXTURE_ENABLED:'false'},ctx)).status,404);
 assert.equal((await handleStagingAdmin(req('enroll'),env,{})).status,403);
 assert.equal((await call('enroll',undefined,'https://evil.example')).status,403);
 assert.equal((await call('enroll',{riderId:'other'})).status,400);
 assert.equal((await call('payment')).status,401);
 const issued=await call('enroll');assert.equal(issued.status,200);assert.equal(issued.headers.get('Cache-Control'),'no-store');
 const {proof}=await issued.json();assert.match(proof,/^[a-f0-9]{64}$/);
 const login=await call('session',{proof});assert.equal(login.status,200);assert.match(login.headers.get('Set-Cookie'),/Max-Age=900/);
 const cookie=login.headers.get('Set-Cookie').split(';')[0];
 assert.equal((await call('session',{proof})).status,401);
 assert.equal((await call('payment',undefined,origin,cookie)).status,404);
 assert.equal((await call('logout',undefined,origin,cookie)).status,200);
 assert.equal((await call('payment',undefined,origin,cookie)).status,401);
 assert.equal(env.EXCURSION_RIDER_ENABLED,'false');assert.ok([...maps.keys()].every(k=>k.startsWith('owner-fixture-')));
});

import {riderFixturePage} from './staging-rider-fixture-page.mjs';
test('fixture page requires owner and gate, renders no credentials and valid client script',async()=>{
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_ACCESS_AUD:'aud',EXCURSION_OWNER_EMAIL:'owner@example.test'};
 const ctx={access:{aud:'aud',getIdentity:async()=>({email:'owner@example.test'})}};
 const req=()=>new Request(origin+base);
 assert.equal((await handleStagingAdmin(req(),env,{})).status,403);
 assert.equal((await handleStagingAdmin(req(),{...env,EXCURSION_RIDER_FIXTURE_ENABLED:'false'},ctx)).status,404);
 assert.equal((await handleStagingAdmin(new Request(origin+base,{method:'POST'}),env,ctx)).status,405);
 const r=await handleStagingAdmin(req(),env,ctx);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.match(r.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
 const html=await r.text();assert.match(html,/Create test credential/);assert.match(html,/Sign out/);assert.doesNotMatch(html,/owner@example|localStorage|sessionStorage/);
 const script=html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1];assert.doesNotThrow(()=>new Function(script));
});
