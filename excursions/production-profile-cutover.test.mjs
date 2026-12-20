import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionProfileCutover} from './production-profile-cutover.mjs';
test('private cutover denies migration before evidence is complete',async()=>{
 let reads=0,seeds=0,role='owner',evidence={};
 const id='rider-test';
 const profile={riderId:id,phone:'4055550100',name:'Test'};
 const migrate=createProductionProfileCutover({namespace:{getByName:()=>({read:async()=>null,seed:async(i,p)=>{assert.equal(i,id);assert.deepEqual(p,profile);seeds++}})},loadExistingProfile:async()=>{reads++;return profile},authenticateOwner:async()=>({role}),readCutoverEvidence:async()=>evidence});
 await assert.rejects(()=>migrate(new Request('https://example.test'),id));
 assert.equal(reads,0);
 evidence={legacyIngressBlocked:true,directIngressBlocked:true,allLegacyWritersStopped:true,outstandingWritesDrained:true,sourceSnapshotVerified:true};
 role='rider';
 await assert.rejects(()=>migrate(new Request('https://example.test'),id));
 assert.equal(reads,0);
 role='owner';
 assert.deepEqual(await migrate(new Request('https://example.test'),id),{status:'initialized'});
 assert.equal(seeds,1);
});
