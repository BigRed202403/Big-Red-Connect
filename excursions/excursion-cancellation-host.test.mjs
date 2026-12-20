import test from 'node:test';import assert from 'node:assert/strict';import {createExcursionCancellationHost} from './excursion-cancellation-host.mjs';
const origin='https://example.test',input={id:'excursion-a',commandId:'cancel-a',expectedRevision:1},actor={role:'rider',id:'rider-a'};
test('cancellation host prohibits caller-controlled refund, timestamp and reason',async()=>{
 let calls=0;
 const host=createExcursionCancellationHost({origin,role:'rider',authenticate:async()=>actor,isReady:e=>e.on,dispatch:async(a,b)=>{calls++;assert.deepEqual(a,actor);assert.deepEqual(b,input);return {ok:true,revision:2,booking:{refundDueCents:6000,refundStatus:'pending'}}}});
 const req=(b=input,o=origin)=>new Request(origin+'/secure-rider/excursions/cancel',{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify(b)});
 assert.equal((await host(req(),{on:false})).status,404);assert.equal((await host(req(input,'https://other.test'),{on:true})).status,403);
 for(const key of ['refundDueCents','reason','nowMs','riderId'])assert.equal((await host(req({...input,[key]:0}),{on:true})).status,400);
 assert.deepEqual(await (await host(req(),{on:true})).json(),{ok:true,revision:2,refundDueCents:6000,refundStatus:'pending'});assert.equal(calls,1);
});
