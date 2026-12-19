import test from 'node:test';
import assert from 'node:assert/strict';
import {createOperationalAdminHost,createOwnedExcursionHost} from './operational-app-host.mjs';
const origin='https://app.example',env={EXCURSION_OPERATIONAL_TIMING_ENABLED:'true',EXCURSION_RIDER_ENABLED:'true'},owner={role:'owner',id:'owner-a'},rider={role:'rider',id:'rider-a'};
const get=p=>new Request(origin+p);
test('owner board is disabled by default and rejects header-only or rider identity',async()=>{
 let calls=0;
 for(const a of [null,rider,owner]){
  const h=createOperationalAdminHost({origin,authenticateOwner:async()=>a,readBoard:async()=>{calls++;return {serverNowMs:1,bookings:[]}}});
  assert.equal((await h(get('/secure-admin/excursions/board'),{})).status,404);
  const r=await h(get('/secure-admin/excursions/board'),env);assert.equal(r.status,a===owner?200:401);
 }
 assert.equal(calls,1);
});
test('existing owner host mounts same-origin operational timing, never browser timestamp',async()=>{
 let args;
 const h=createOperationalAdminHost({origin,authenticateOwner:async()=>owner,dispatch:async(...x)=>{args=x;return {ok:true,revision:4}}});
 const body={action:'arrive',id:'booking-a',commandId:'command-a',expectedRevision:3};
 const req=(data,from=origin)=>new Request(origin+'/secure-admin/excursions/timing',{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(data)});
 assert.equal((await h(req({...body,nowMs:1}),env)).status,400);
 assert.equal((await h(req(body,'https://evil.example'),env)).status,403);
 assert.equal((await h(req(body),env)).status,200);assert.deepEqual(args,[env,body,owner]);
});
test('owned excursion host uses guarded session and passes only server-verified identity',async()=>{
 let seen;
 const h=createOwnedExcursionHost({origin,sessions:{authenticate:async()=>rider},readOwned:async(e,a)=>{seen=a;return {serverNowMs:1,bookings:[]}}});
 assert.equal((await h(get('/secure-rider/excursions?riderId=other'),env)).status,404);
 assert.equal((await h(get('/secure-rider/excursions'),{...env,EXCURSION_RIDER_ENABLED:'false'})).status,404);
 assert.equal((await h(get('/secure-rider/excursions'),env)).status,200);assert.deepEqual(seen,rider);
 const denied=createOwnedExcursionHost({origin,sessions:{authenticate:async()=>null},readOwned:async()=>{throw Error()}});
 assert.equal((await denied(get('/secure-rider/excursions'),env)).status,401);
});
