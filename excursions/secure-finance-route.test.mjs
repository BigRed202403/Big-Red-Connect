import test from 'node:test';
import assert from 'node:assert/strict';
import gateway from '../bigred-admin-gateway-command-center.js';
const owner={access:{getIdentity:async()=>({email:'BIGREDTRANSPORTATION@ICLOUD.COM'})}};
const other={access:{getIdentity:async()=>({email:'not-owner@example.invalid'})}};
const request=(suffix='',method='GET')=>new Request('https://example.invalid/secure-admin/finance'+suffix,{method,headers:{'X-Role':'admin','X-User-Id':'spoof'}});
function setup(enabled='true'){
 const calls=[];
 return {calls,env:{EXCURSION_FINANCE_ENABLED:enabled,RESERVATION_LOCK:{getByName(name){assert.equal(name,'BIG_RED');return {fetch(r){calls.push(r);return Response.json({items:[],pageTotals:{},nextCursor:null})}}}}}};
}
test('secure finance route cannot be accessed by forged headers or non-owner',async()=>{
 const {env,calls}=setup();
 assert.equal((await gateway.fetch(request(),env,{})).status,401);
 assert.equal((await gateway.fetch(request(),env,other)).status,403);
 assert.equal(calls.length,0);
});
test('finance stays disabled unless explicit string flag is configured',async()=>{
 for(const flag of ['false',true,'TRUE',null]){
  const {env,calls}=setup(flag);
  assert.equal((await gateway.fetch(request(),env,owner)).status,404);
  assert.equal(calls.length,0);
 }
});
test('owner finance read forwards only bounded pagination into private coordinator',async()=>{
 const {env,calls}=setup();
 const res=await gateway.fetch(request('?limit=10&after=abc'),env,owner);
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');
 assert.equal(calls[0].url,'https://coordinator.internal/finance?after=abc&limit=10');
 assert.equal(calls[0].headers.get('X-Role'),null);
 assert.deepEqual(await res.json(),{items:[],pageTotals:{},nextCursor:null});
});
test('finance rejects writes, malformed pagination and missing binding',async()=>{
 const {env,calls}=setup();
 assert.equal((await gateway.fetch(request('','POST'),env,owner)).status,405);
 for(const q of ['?limit=0','?limit=101','?limit=2&limit=3','?role=admin']){
  assert.equal((await gateway.fetch(request(q),env,owner)).status,400);
 }
 assert.equal(calls.length,0);
 assert.equal((await gateway.fetch(request(),{EXCURSION_FINANCE_ENABLED:'true'},owner)).status,503);
});
test('other protected routes still work without finance enabled',async()=>{
 const {env,calls}=setup('false');
 const res=await gateway.fetch(new Request('https://example.invalid/secure-admin/command-center'),env,owner);
 assert.equal(res.status,200);assert.match(res.headers.get('content-type'),/text\/html/);
 assert.equal(calls.length,0);
});
