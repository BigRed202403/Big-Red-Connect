import test from 'node:test';
import assert from 'node:assert/strict';
import {createDriverGateway} from './driver-gateway.mjs';
const base={id:'booking-a',action:'confirm',commandId:'command-a',expectedRevision:2};
const req=(body=base,path='/internal/excursions/command',method='POST')=>new Request('https://isolated.invalid'+path,{method,...(method==='POST'?{body:JSON.stringify(body)}:{})});
const actor={id:'driver-a',role:'driver'};
test('gateway rejects unauthenticated and rider identities',async()=>{
 for(const identity of [null,{id:'rider-a',role:'rider'}]){
  const gateway=createDriverGateway({authenticate:async()=>identity,resolveInput:async()=>{throw Error('must not run')}});
  assert.equal((await gateway(req(),{})).status,401);
 }
});
test('gateway rejects unauthorized booking and unknown action',async()=>{
 const gateway=createDriverGateway({authenticate:async()=>actor,resolveInput:async()=>({authorized:false})});
 assert.equal((await gateway(req(),{})).status,403);
 assert.equal((await gateway(req({...base,action:'arbitrary'}),{})).status,400);
});
test('gateway ignores untrusted payment assertions and forwards verified server inputs only',async()=>{
 const trusted={payment:{reference:'verified-reference',verified:true,amountCents:6000}};
 let received;
 const gateway=createDriverGateway({authenticate:async()=>actor,resolveInput:async()=>({authorized:true,input:trusted}),dispatch:async(env,c)=>{received=c;return {ok:true}}});
 assert.equal((await gateway(req({...base,input:{payment:{reference:'forged',verified:true,amountCents:1}},role:'admin'}),{})).status,200);
 assert.deepEqual(received,{...base,input:trusted});
});
test('gateway handles conflict and service failure without leaking details',async()=>{
 for(const status of [409,503]){
  const gateway=createDriverGateway({authenticate:async()=>actor,resolveInput:async()=>({authorized:true}),dispatch:async()=>{throw Object.assign(Error('private detail'),{status})}});
  const response=await gateway(req(),{});assert.equal(response.status,status);assert.equal((await response.text()).includes('private detail'),false);
 }
});
test('gateway rejects wrong routes, methods, malformed revisions and oversized requests',async()=>{
 const gateway=createDriverGateway({authenticate:async()=>actor,resolveInput:async()=>({authorized:true})});
 assert.equal((await gateway(req(base,'/public'),{})).status,404);
 assert.equal((await gateway(req(base,'/internal/excursions/command','GET'),{})).status,405);
 assert.equal((await gateway(req({...base,expectedRevision:-1}),{})).status,400);
 assert.equal((await gateway(req({...base,padding:'x'.repeat(9000)}),{})).status,413);
});
