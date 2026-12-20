import test from 'node:test';
import assert from 'node:assert/strict';
import {createSecureProfileClient} from '../rider/secure-profile-client.mjs';
test('browser uses session-owned endpoint for read and update',async()=>{
 const calls=[];
 const client=createSecureProfileClient({request:async(url,options)=>{calls.push({url,options});return Response.json(options.method==='GET'?{riderId:'rider-test',name:'Test'}:{ok:true})}});
 assert.equal((await client.load()).riderId,'rider-test');
 assert.deepEqual(await client.update({name:'Updated'}),{ok:true});
 for(const {url,options} of calls){assert.equal(url,'/secure-rider/profile');assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');}
 assert.deepEqual(JSON.parse(calls[1].options.body),{name:'Updated'});
 for(const patch of [{riderId:'rider-other'},{phone:'4055550100'},null,[]])await assert.rejects(()=>client.update(patch));
 assert.equal(calls.length,2);
});
test('failed secure profile reads never fall back',async()=>{
 for(const status of [401,404,503]){
  let calls=0;
  const client=createSecureProfileClient({request:async()=>{calls++;return new Response(null,{status})}});
  await assert.rejects(()=>client.load(),{status});assert.equal(calls,1);
 }
 await assert.rejects(()=>createSecureProfileClient({request:async()=>Response.json({riderId:'invalid'})}).load());
});
