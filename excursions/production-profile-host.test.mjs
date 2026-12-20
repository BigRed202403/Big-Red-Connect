import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionProfileHost} from './production-profile-host.mjs';
const origin='https://rider.example.com',url=origin+'/secure-rider/profile';
function fixture(actor={role:'rider',id:'rider-a'},ready=true){
 const calls=[];
 const host=createProductionProfileHost({origin,isReady:()=>ready,sessions:{authenticate:async()=>actor},profileStore:{get:async key=>{calls.push(key);return JSON.stringify({riderId:'rider-a',phone:'4055550123',name:'Test'})},update:async(id,patch)=>calls.push([id,patch])}});
 const patch=(body,headers={},target=url)=>host(new Request(target,{method:'PATCH',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)}));
 return {host,patch,calls};
}
test('production profile route reads and updates only session-owned profile',async()=>{
 const {host,patch,calls}=fixture();
 assert.equal((await host(new Request(url))).status,200);
 assert.equal((await patch({name:'Updated'})).status,200);
 assert.deepEqual(calls,['profile:rider-a',['rider-a',{name:'Updated'}]]);
});
test('production profile route rejects identity injection and oversized body',async()=>{
 const {patch,calls}=fixture();
 for(const body of [{riderId:'rider-b',name:'Wrong'},{phone:'4055550124'},{notes:'x'.repeat(17000)}])assert.equal((await patch(body)).status,400);
 assert.deepEqual(calls,[]);
});
test('production profile route denies cross-origin, query, unauthenticated and disabled writes',async()=>{
 const {patch,calls}=fixture();
 assert.equal((await patch({name:'New'},{Origin:'https://other.example.com'})).status,404);
 assert.equal((await patch({name:'New'},{},url+'?id=rider-b')).status,404);
 assert.equal((await fixture(null).patch({name:'New'})).status,401);
 assert.equal((await fixture(undefined,false).patch({name:'New'})).status,404);
 assert.deepEqual(calls,[]);
});
