import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiderEnrollment} from './rider-enrollment.mjs';
import {createIdentityProofs} from './rider-identity-proof.mjs';
const origin='https://staging.example';
function fixture(){
 const records=new Map();let t=1000,actor={id:'operator',role:'owner'};
 const store={async create(k,v){if(records.has(k))throw Error('collision');records.set(k,v)},async consume(k,now){const v=records.get(k);records.delete(k);return v?.expiresAt>now?v:null}};
 const enrollment=createRiderEnrollment({store,origin,authenticateOwner:async()=>actor,now:()=>t,ttlMs:1000});
 const req=(from=origin,method='POST')=>new Request(origin+'/private/enrollment',{method,headers:{Origin:from,'X-Role':'owner'}});
 return {enrollment,req,records,store,setActor:a=>actor=a,expire:()=>t=2000};
}
test('operator-assisted enrollment denies unverified contact and forged owner headers',async()=>{
 const f=fixture();await assert.rejects(f.enrollment.issue(f.req(),{riderId:'r',contactVerified:false}));
 f.setActor({id:'r',role:'rider'});await assert.rejects(f.enrollment.issue(f.req(),{riderId:'r',contactVerified:true}));
 f.setActor(null);await assert.rejects(f.enrollment.issue(f.req(),{riderId:'r',contactVerified:true}));assert.equal(f.records.size,0);
});
test('enrollment rejects cross-origin and non-POST issuance',async()=>{
 const f=fixture();for(const req of [f.req('https://evil.example'),f.req(origin,'GET')])await assert.rejects(f.enrollment.issue(req,{riderId:'r',contactVerified:true}));assert.equal(f.records.size,0);
});
test('enrollment credential is opaque, hashed, and atomically single use',async()=>{
 const f=fixture(),token=await f.enrollment.issue(f.req(),{riderId:'r',contactVerified:true});
 assert.match(token,/^[a-f0-9]{64}$/);assert.notEqual([...f.records.keys()][0],token);
 const results=await Promise.all([f.enrollment.resolveVerifiedIdentity(token),f.enrollment.resolveVerifiedIdentity(token)]);
 assert.equal(results.filter(Boolean).length,1);assert.deepEqual(results.find(Boolean),{riderId:'r'});
});
test('expired enrollment and raw legacy identity fail closed',async()=>{
 const f=fixture(),token=await f.enrollment.issue(f.req(),{riderId:'r',contactVerified:true});f.expire();
 assert.equal(await f.enrollment.resolveVerifiedIdentity(token),null);assert.equal(await f.enrollment.resolveVerifiedIdentity({riderId:'r'}),null);
});
test('enrollment exchange composes with existing one-use identity proof interface',async()=>{
 const f=fixture(),token=await f.enrollment.issue(f.req(),{riderId:'r',contactVerified:true});
 const proofs=createIdentityProofs({store:f.store,resolveVerifiedIdentity:f.enrollment.resolveVerifiedIdentity,now:()=>1000});
 const proof=await proofs.issue(token);await assert.rejects(proofs.issue(token));assert.deepEqual(await proofs.consume(proof),{riderId:'r'});
});
