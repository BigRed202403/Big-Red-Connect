import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionProfileStorage} from './production-profile-storage.mjs';
test('production profile adapter selects canonical namespace and exposes no seed',async()=>{
 const calls=[];
 const store=createProductionProfileStorage({getByName(id){calls.push(id);return {read:async key=>({riderId:key,phone:'4055550123'}),update:async(key,patch)=>calls.push([key,patch])}}});
 assert.deepEqual(JSON.parse(await store.get('profile:rider-a')),{riderId:'rider-a',phone:'4055550123'});
 assert.deepEqual(await store.update('rider-a',{name:'New'}),{ok:true});
 assert.deepEqual(calls,['rider-a','rider-a',['rider-a',{name:'New'}]]);
 assert.equal(store.seed,undefined);
 await assert.rejects(store.get('phone:4055550123'));
 await assert.rejects(store.update('../rider-a',{}));
});
test('production profile adapter fails closed on unavailable namespace and missing profile',async()=>{
 assert.throws(()=>createProductionProfileStorage({}));
 const store=createProductionProfileStorage({getByName:()=>({read:async()=>null,update:async()=>{throw Error('Unavailable')}})});
 assert.equal(await store.get('profile:rider-a'),null);
 await assert.rejects(store.update('rider-a',{name:'New'}));
});
