import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionProfileMigration} from './production-profile-migration.mjs';
test('migration requires owner and write fence; preserves canonical record without overwrite',async()=>{
 const id='rider-one',profile={riderId:id,phone:'+12025550101',name:'Test Rider',notificationId:'existing-notification'};
 let owner=false,fenced=false,stored=null,reads=0,seeds=0;
 const migrate=createProductionProfileMigration({
  namespace:{getByName:key=>{assert.equal(key,id);return {read:async()=>stored,seed:async(key,p)=>{assert.equal(key,id);assert.equal(stored,null);stored=structuredClone(p);seeds++}}}},
  loadExistingProfile:async()=>{reads++;return profile},
  authenticateOwner:async()=>owner?{role:'owner'}:{role:'rider'},
  legacyWritesFenced:async()=>fenced
 });
 await assert.rejects(migrate({},id));owner=true;
 await assert.rejects(migrate({},id));assert.equal(reads,0);
 fenced=true;await assert.rejects(migrate({},'invalid'));
 assert.deepEqual(await migrate({},id),{status:'initialized'});assert.deepEqual(stored,profile);
 stored.name='Updated Rider';
 assert.deepEqual(await migrate({},id),{status:'already-initialized'});assert.equal(stored.name,'Updated Rider');assert.equal(seeds,1);
});
test('migration rejects mismatched canonical identity before accessing destination',async()=>{
 const migrate=createProductionProfileMigration({namespace:{getByName:()=>assert.fail('unexpected destination')},loadExistingProfile:async()=>({riderId:'rider-other',phone:'+12025550101'}),authenticateOwner:async()=>({role:'owner'}),legacyWritesFenced:async()=>true});
 await assert.rejects(migrate({},'rider-one'));
});
