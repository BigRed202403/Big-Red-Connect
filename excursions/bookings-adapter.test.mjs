import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchCommand,standardRideWindow,publicExcursionAvailable,DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
test('adapter uses the shared driver lock for all callers',async()=>{
 let key,command;
 const env={RESERVATION_LOCK:{getByName(k){key=k;return {fetch:async (url,init)=>{command=JSON.parse(init.body);return Response.json({ok:true});}}}}};
 assert.deepEqual(await dispatchCommand(env,{action:'reserve',id:'standard'}),{ok:true});
 assert.equal(key,DRIVER_LOCK_KEY);assert.equal(command.id,'standard');
});
test('adapter fails closed on missing or unreachable lock',async()=>{
 await assert.rejects(dispatchCommand({},{}),{status:503});
 await assert.rejects(dispatchCommand({RESERVATION_LOCK:{getByName(){throw Error('offline')}}},{}),{status:503});
});
test('adapter handles conflict and malformed response',async()=>{
 const env=response=>({RESERVATION_LOCK:{getByName:()=>({fetch:async()=>response})}});
 await assert.rejects(dispatchCommand(env(Response.json({ok:false},{status:409})),{}),{status:409});
 await assert.rejects(dispatchCommand(env(new Response('invalid')),{}),{status:503});
 await assert.rejects(dispatchCommand(env(Response.json({ok:false})),{}),{status:503});
});
test('standard ride window validates trusted schedule inputs',()=>{
 assert.deepEqual(standardRideWindow({metrics:{minutes:30}},{pickupMs:3600000,repositionMinutes:10,bufferMinutes:15}),{startMs:3000000,endMs:6300000,bufferMs:900000});
 assert.throws(()=>standardRideWindow({metrics:{minutes:0}},{pickupMs:3600000,repositionMinutes:10,bufferMinutes:15}),{status:422});
 assert.throws(()=>standardRideWindow({metrics:{minutes:30}},{pickupMs:1,repositionMinutes:10,bufferMinutes:15}),{status:422});
 assert.equal(publicExcursionAvailable(),false);
});
