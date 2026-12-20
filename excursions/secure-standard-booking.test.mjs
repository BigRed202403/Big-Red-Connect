import test from 'node:test';
import assert from 'node:assert/strict';
import {createSecureStandardBookingHost} from './secure-standard-booking-host.mjs';
import {createSecureStandardBookingClient} from '../rider/secure-standard-booking-client.mjs';
const origin='https://example.test',owner='rider-a',other='rider-b',url=origin+'/secure-rider/bookings',now=Date.parse('2026-01-01T00:00:00Z');
const point={address:'123 Example St',name:null,placeId:null,lat:null,lng:null};
const draft={pickup:{...point,gate:''},dropoff:point,stops:[],scheduledFor:'2026-01-02T00:00:00.000Z',passengers:1,luggageCount:0,planBy:'pickup',paymentMethod:'cash',estimatedFare:20};
const record=(id,riderId)=>({id,status:'REQUESTED',pickup:{...point,gate:'123'},dropoff:point,rider:{riderId,phone:'private',name:'private',partySize:1},pricing:{estimate:20},driverSecret:'hidden'});
function fixture(){
 const calls=[];const records=[record('a',owner),record('b',other)];
 const host=createSecureStandardBookingHost({origin,sessions:{authenticate:async req=>req.headers.get('Cookie')==='valid'?{role:'rider',id:owner}:null},isReady:e=>e?.enabled===true,clock:()=>now,adapter:{
  readOwned:async(o,i)=>{calls.push(['read',o,i]);return records.find(r=>r.id===i)},
  listOwned:async o=>{calls.push(['list',o]);return records},
  requestOwned:async(o,key,d)=>{calls.push(['request',o,key,d]);return {status:'requested',id:'new'}},
  cancelOwned:async(o,i)=>{calls.push(['cancel',o,i]);return {status:i==='a'?'cancelled':'not_found'}}
 }});
 const run=(path='',{method='GET',data,auth=true,source=origin,enabled=true}={})=>host(new Request(url+path,{method,headers:{...(auth?{Cookie:'valid'}:{}),...(source?{Origin:source}:{}),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})}),{enabled});
 return {calls,run};
}
test('booking routes reject disabled, anonymous, cross-origin and malformed requests before accessing data',async()=>{
 const {calls,run}=fixture();
 assert.equal((await run('',{enabled:false})).status,404);
 assert.equal((await run('',{auth:false})).status,401);
 assert.equal((await run('',{source:'https://evil.test'})).status,404);
 assert.equal((await run('?riderId=rider-b')).status,400);
 assert.equal((await run('?id=a&id=b')).status,400);
 assert.equal((await run('',{method:'POST',source:null,data:{requestId:'key',draft}})).status,403);
 assert.deepEqual(calls,[]);
});
test('owned list and record responses filter foreign riders and internal data',async()=>{
 const {run,calls}=fixture();
 const list=await (await run()).json();assert.equal(list.length,1);assert.equal(list[0].id,'a');assert.equal(list[0].rider.phone,undefined);assert.equal(list[0].driverSecret,undefined);
 assert.equal((await run('?id=b')).status,404);
 assert.equal((await run('?id=a')).status,200);
 assert.deepEqual(calls,[['list',owner],['read',owner,'b'],['read',owner,'a']]);
});
test('creation rejects caller identity, quote fields outside schema and invalid drafts',async()=>{
 const {calls,run}=fixture();
 for(const data of [{requestId:'key',draft,riderId:other},{requestId:'key',draft:{...draft,riderId:other}},{requestId:'key',draft:{...draft,passengers:9}},{requestId:'key',draft:{...draft,scheduledFor:'2025-01-01T00:00:00.000Z'}}])assert.equal((await run('',{method:'POST',data})).status,400);
 assert.deepEqual(calls,[]);
 const res=await run('',{method:'POST',data:{requestId:'key',draft}});assert.equal(res.status,201);assert.deepEqual(await res.json(),{id:'new'});assert.deepEqual(calls,[['request',owner,'key',draft]]);
});
test('cancellation delegates atomic owner check without caller identity',async()=>{
 const {run,calls}=fixture();
 assert.equal((await run('?id=a',{method:'POST',data:{action:'cancel',riderId:other}})).status,400);
 assert.equal((await run('?id=b',{method:'POST',data:{action:'cancel'}})).status,404);
 assert.equal((await run('?id=a',{method:'POST',data:{action:'cancel'}})).status,200);
 assert.deepEqual(calls,[['cancel',owner,'b'],['cancel',owner,'a']]);
});
test('browser client sends only allowed draft fields and reuses retry ID',async()=>{
 const calls=[];let seq=0;
 const c=createSecureStandardBookingClient({newId:()=>String(++seq),request:async(u,o)=>{calls.push([u,o]);return Response.json({id:'new'})}});
 const payload={pickup:draft.pickup,dropoff:draft.dropoff,stops:[],scheduledFor:draft.scheduledFor,rider:{riderId:other,phone:'private',partySize:1},metadata:{luggageCount:0,planBy:'pickup',secret:'internal'},pricing:{estimate:20,paymentMethod:'cash'}};
 await c.createResponse(payload);await c.createResponse(payload);await c.createResponse({...payload,pricing:{estimate:22,paymentMethod:'cash'}});
 assert.equal(seq,2);assert.deepEqual(JSON.parse(calls[0][1].body),{requestId:'1',draft});assert.equal(calls[0][1].credentials,'same-origin');assert.equal(calls[0][1].redirect,'error');assert.equal(calls[0][0],'/secure-rider/bookings');
});
