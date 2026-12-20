import test from 'node:test';import assert from 'node:assert/strict';import {createOwnerExcursionReviewHost} from './owner-excursion-review-host.mjs';
const origin='https://example.test',actor={role:'owner',id:'owner'},input={id:'booking-a',action:'approve',commandId:'review-a',expectedRevision:1,reviewed:true,repositionMinutes:15};
const req=(b=input,o=origin)=>new Request(origin+'/secure-admin/excursions/review',{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify(b)});
test('owner-reviewed request cannot alter quote, forge identity, or bypass gate',async()=>{
 let calls=0;const host=createOwnerExcursionReviewHost({origin,authenticate:async()=>actor,isReady:e=>e.on,dispatch:async(a,b)=>{calls++;assert.deepEqual(a,actor);assert.deepEqual(b,input);return {ok:true,revision:2}}});
 assert.equal((await host(req(),{on:false})).status,404);
 assert.equal((await host(req(input,'https://other.test'),{on:true})).status,403);
 assert.equal((await host(req({...input,pickupFeeCents:0}),{on:true})).status,400);
 assert.equal((await host(req({...input,reviewed:false}),{on:true})).status,400);
 assert.equal((await host(req(),{on:true})).status,200);assert.equal(calls,1);
 const rider=createOwnerExcursionReviewHost({origin,authenticate:async()=>({role:'rider',id:'rider'}),isReady:()=>true,dispatch:()=>assert.fail()});assert.equal((await rider(req(),{})).status,401);
});
