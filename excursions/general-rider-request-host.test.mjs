import test from 'node:test';
import assert from 'node:assert/strict';
import {createGeneralRiderRequestHost,createExcursionDurationHost} from './general-rider-request-host.mjs';
const origin='https://app.example',now=1700000000000,actor={id:'rider-a',role:'rider'},env={EXCURSION_RIDER_ENABLED:'true',EXCURSION_GENERAL_REQUEST_ENABLED:'true'};
const draft={pickupMs:now+3600000,durationMinutes:120,passengers:4,itinerary:{type:'private',pickup:'A',dropoff:'B',description:'Tour'}};
const req=(action,b,from=origin)=>new Request(origin+'/secure-rider/excursions/'+action,{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(b)});
test('general request uses authenticated identity, trusted pricing, current quote and immutable request id',async()=>{
 let args,fee=1000;
 const host=createGeneralRiderRequestHost({origin,sessions:{authenticate:async()=>actor},resolvePricing:async()=>({highDemand:false,pickupFeeCents:fee}),dispatch:async(...a)=>{args=a;return {ok:true,revision:1}},clock:()=>now});
 const quote=await (await host(req('quote',{draft}),env)).json();assert.equal(quote.estimatedTotalCents,13000);
 const payload={draft,requestId:'request-a',policyVersion:quote.policyVersion,acknowledged:true,estimatedTotalCents:quote.estimatedTotalCents,pickupFeeCents:quote.pickupFeeCents,minimumMinutes:quote.minimumMinutes};
 assert.equal((await host(req('request',{...payload,riderId:'forged'}),env)).status,400);
 assert.equal((await host(req('request',{...payload,acknowledged:false}),env)).status,400);
 assert.equal((await host(req('request',payload,'https://other.example'),env)).status,403);
 assert.equal((await host(req('request',payload),env)).status,200);const command=args[1];
 assert.equal(command.input.pickupFeeCents,1000);assert.equal(command.input.acknowledged,true);assert.deepEqual(args[2],actor);
 assert.equal((await host(req('request',payload),env)).status,200);assert.deepEqual(args[1],command);
 fee=2000;assert.equal((await host(req('request',payload),env)).status,409);
});
test('general request fails closed for absent authentication, disabled route or unavailable pricing',async()=>{
 const mk=(identity,pricing)=>createGeneralRiderRequestHost({origin,sessions:{authenticate:async()=>identity},resolvePricing:async()=>pricing,dispatch:async()=>{throw Error()},clock:()=>now});
 assert.equal((await mk(null,{})(req('quote',{draft}),env)).status,401);
 assert.equal((await mk(actor,{})(req('quote',{draft}),env)).status,503);
 assert.equal((await mk(actor,{})(req('quote',{draft}),{})).status,404);
 assert.equal((await mk(actor,{highDemand:true,pickupFeeCents:0})(req('quote',{draft:{...draft,durationMinutes:60}}),env)).status,503);
});

test('duration route is authenticated, bounded, origin checked and non-mutating',async()=>{
 let calls=[];let identity=actor;
 const h=createExcursionDurationHost({origin,sessions:{authenticate:async()=>identity},resolveDuration:async input=>{calls.push(input);return {drivingMinutes:45,private:'not returned'}}});
 const payload={pickup:'A',dropoff:'B',stops:['C']};
 const run=(b=payload,o=origin,otherEnv=env)=>h(new Request(origin+'/secure-rider/excursions/duration',{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify(b)}),otherEnv);
 assert.equal((await run(payload,'https://bad.example')).status,403);
 identity=null;assert.equal((await run()).status,401);identity=actor;
 assert.equal((await run({...payload,actor:{id:'fake'}})).status,400);
 assert.equal((await run({...payload,stops:['a','b','c','d']})).status,400);
 assert.equal((await run(payload,origin,{...env,EXCURSION_GENERAL_REQUEST_ENABLED:'false'})).status,404);
 assert.equal(calls.length,0);
 assert.deepEqual(await (await run()).json(),{drivingMinutes:45});assert.deepEqual(calls,[{...payload,actor}]);
});
