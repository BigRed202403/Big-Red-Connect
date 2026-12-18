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

const driverRequest=(suffix='',method='GET')=>new Request('https://example.invalid/secure-admin/driver/payment'+suffix,{method,headers:{'X-Role':'driver'}});
function driverSetup(flag='true'){
 const calls=[];
 const view={bookingId:'ride-1',revision:3,rideKind:'standard',status:'balance_due',recordedOutstandingCents:1000};
 const env={EXCURSION_FINANCE_ENABLED:flag,RESERVATION_LOCK:{getByName(name){assert.equal(name,'BIG_RED');return {fetch(r){calls.push(r);return new URL(r.url).searchParams.get('id')===view.bookingId?Response.json(view):Response.json({error:'not found'},{status:404})}}}}};
 return {calls,env,view};
}
test('driver payment route rejects unauthenticated, non-owner and disabled requests',async()=>{
 const {env,calls}=driverSetup();
 assert.equal((await gateway.fetch(driverRequest('?id=ride-1'),env,{})).status,401);
 assert.equal((await gateway.fetch(driverRequest('?id=ride-1'),env,other)).status,403);
 for(const flag of ['false',true,undefined]){
  const e={...env,EXCURSION_FINANCE_ENABLED:flag};
  assert.equal((await gateway.fetch(driverRequest('?id=ride-1'),e,owner)).status,404);
 }
 assert.equal(calls.length,0);
});
test('driver payment is one booking only and exposes no request headers to coordinator',async()=>{
 const {env,calls,view}=driverSetup();
 const res=await gateway.fetch(driverRequest('?id=ride-1'),env,owner);
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
 assert.deepEqual(await res.json(),view);
 assert.equal(calls.length,1);assert.equal(calls[0].url,'https://coordinator.internal/driver-payment?id=ride-1');
 assert.equal(calls[0].method,'GET');assert.equal(calls[0].headers.get('X-Role'),null);
 assert.equal((await gateway.fetch(driverRequest('?id=missing'),env,owner)).status,404);
});
test('driver payment cannot mutate balances or forward unsupported parameters',async()=>{
 const {env,calls}=driverSetup();
 for(const q of ['','?id=','?id=ride-1&id=ride-2','?id=ride-1&amount=100'])assert.equal((await gateway.fetch(driverRequest(q),env,owner)).status,400);
 for(const method of ['POST','PUT','DELETE'])assert.equal((await gateway.fetch(driverRequest('?id=ride-1',method),env,owner)).status,405);
 assert.equal(calls.length,0);
 assert.equal((await gateway.fetch(driverRequest('?id=ride-1'),{EXCURSION_FINANCE_ENABLED:'true'},owner)).status,503);
});

const settlementRequest=(origin='https://example.invalid',body={id:'ride-1',expectedRevision:3,action:'record_received',confirmedReceived:true})=>new Request('https://example.invalid/secure-admin/driver/settlement',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Role':'admin'},body:JSON.stringify(body)});
function settlementSetup(){
 const calls=[];
 const env={EXCURSION_FINANCE_ENABLED:'true',EXCURSION_SETTLEMENT_ENABLED:'true',RESERVATION_LOCK:{getByName(name){assert.equal(name,'BIG_RED');return {async fetch(r){const b=await r.json();calls.push({path:new URL(r.url).pathname,b});return new URL(r.url).pathname==='/settlement-receipt'?Response.json({verified:true,bookingId:'ride-1',rideKind:'standard',reference:'manual-ref',method:'cash',amountCents:1000}):Response.json({ok:true,revision:4})}}}}};
 return {env,calls};
}
test('settlement requires owner, explicit write flag and same-origin request',async()=>{
 const {env,calls}=settlementSetup();
 assert.equal((await gateway.fetch(settlementRequest(),env,{})).status,401);
 assert.equal((await gateway.fetch(settlementRequest(),env,other)).status,403);
 assert.equal((await gateway.fetch(settlementRequest(),{...env,EXCURSION_SETTLEMENT_ENABLED:'false'},owner)).status,404);
 assert.equal((await gateway.fetch(settlementRequest('https://other.invalid'),env,owner)).status,403);
 assert.equal((await gateway.fetch(settlementRequest('null'),env,owner)).status,403);
 assert.equal(calls.length,0);
});
test('owner settlement forwards only authoritative receipt and actor',async()=>{
 const {env,calls}=settlementSetup();
 const res=await gateway.fetch(settlementRequest(),env,owner);
 assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,revision:4});
 assert.equal(calls.length,2);assert.equal(calls[0].path,'/settlement-receipt');assert.equal(calls[0].b.actor.role,'driver');assert.equal(calls[0].b.actor.confirmedReceived,true);
 assert.equal(calls[1].path,'/standard-settlement');assert.equal(calls[1].b.amountCents,1000);assert.equal(calls[1].b.reference,'manual-ref');
});
test('settlement rejects client-supplied amounts and unconfirmed manual tender',async()=>{
 const {env,calls}=settlementSetup();
 for(const body of [{id:'ride-1',expectedRevision:3,action:'record_received'},{id:'ride-1',expectedRevision:3,action:'verify_square',amountCents:1}])assert.equal((await gateway.fetch(settlementRequest('https://example.invalid',body),env,owner)).status,400);
 assert.equal(calls.length,0);
});
