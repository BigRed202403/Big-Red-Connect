import test from 'node:test';
import assert from 'node:assert/strict';
import {createOperationalTimingGateway} from './operational-timing-gateway.mjs';
const origin='https://command.example',base={id:'booking-a',action:'arrive',commandId:'action-a',expectedRevision:3},actor={id:'driver-a',role:'driver'};
const req=(body=base,from=origin,path='/internal/excursions/timing')=>new Request(origin+path,{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)});
test('operational timing gateway requires verified operator, exact origin and booking authorization',async()=>{
 for(const identity of [null,{id:'rider-a',role:'rider'}]){
  const g=createOperationalTimingGateway({origin,authenticate:async()=>identity,authorize:async()=>{throw Error()},dispatch:async()=>{throw Error()}});
  assert.equal((await g(req(),{})).status,401);
 }
 const g=createOperationalTimingGateway({origin,authenticate:async()=>actor,authorize:async()=>false,dispatch:async()=>{throw Error()}});
 assert.equal((await g(req(),{})).status,404);
 assert.equal((await g(req(base,'https://other.example'),{})).status,403);
 assert.equal((await g(req(base,origin,'/internal/excursions/timing?q=1'),{})).status,404);
});
test('operational timing gateway rejects client clocks and forwards only the authorized command and operator',async()=>{
 let args;
 const g=createOperationalTimingGateway({origin,authenticate:async()=>actor,authorize:async c=>c.id==='booking-a'&&c.action==='arrive',dispatch:async(...v)=>{args=v;return {ok:true,revision:4,booking:{private:'not returned'}}}});
 for(const body of [{...base,nowMs:1},{...base,input:{driverPresentMs:1}},{...base,actor:{id:'other'}},{...base,action:'extend'},{...base,expectedRevision:-1}])assert.equal((await g(req(body),{})).status,400);
 const env={};const r=await g(req(),env);assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,revision:4});assert.deepEqual(args,[env,base,actor]);
});
