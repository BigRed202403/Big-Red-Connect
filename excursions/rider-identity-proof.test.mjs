import test from 'node:test';
import assert from 'node:assert/strict';
import {createIdentityProofs} from './rider-identity-proof.mjs';
import {createRiderSessions} from './rider-session.mjs';
function fixture(){
 let t=1000,used=false;const records=new Map();
 const store={async create(k,v){if(records.has(k))throw Error('collision');records.set(k,v)},async consume(k,now){const v=records.get(k);records.delete(k);return v?.expiresAt>now?v:null}};
 const proofs=createIdentityProofs({store,now:()=>t,ttlMs:1000,resolveVerifiedIdentity:async e=>{if(e!=='provider-verified' || used)return null;used=true;return {riderId:'trusted-rider'}}});
 return {proofs,records,advance:()=>t+=1000};
}
test('legacy ID and phone cannot issue identity proof',async()=>{const {proofs}=fixture();await assert.rejects(proofs.issue({riderId:'victim',phone:'5550100'}));assert.equal(await proofs.consume('victim'),null)});
test('opaque proof is hashed at rest and consumed once under concurrency',async()=>{const {proofs,records}=fixture();const p=await proofs.issue('provider-verified');assert.match(p,/^[a-f0-9]{64}$/);assert.notEqual([...records.keys()][0],p);const results=await Promise.all([proofs.consume(p),proofs.consume(p)]);assert.equal(results.filter(Boolean).length,1);assert.deepEqual(results.find(Boolean),{riderId:'trusted-rider'});await assert.rejects(proofs.issue('provider-verified'))});
test('expired identity proof cannot start a session',async()=>{const {proofs,advance}=fixture();const p=await proofs.issue('provider-verified');advance();assert.equal(await proofs.consume(p),null)});
test('session identity derives exclusively from verified one-use proof',async()=>{const {proofs}=fixture();const m=new Map(),store={async create(k,v){m.set(k,v)},async get(k){return m.get(k)},async delete(k){m.delete(k)}};const sessions=createRiderSessions({store,origin:'https://test.example',consumeVerifiedProof:proofs.consume});const p=await proofs.issue('provider-verified');const c=(await sessions.issue(p)).setCookie.split(';')[0];await assert.rejects(sessions.issue(p));const actor=await sessions.authenticate(new Request('https://test.example',{headers:{Cookie:c,'X-Rider-Id':'victim'}}));assert.deepEqual(actor,{id:'trusted-rider',role:'rider'})});
