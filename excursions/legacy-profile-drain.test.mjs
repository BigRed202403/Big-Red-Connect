import test from 'node:test';
import assert from 'node:assert/strict';
import {createLegacyProfileDrainCheck} from './legacy-profile-drain.mjs';
const complete={legacyIngressBlocked:true,directIngressBlocked:true,allLegacyWritersStopped:true,outstandingWritesDrained:true,sourceSnapshotVerified:true};
test('migration requires every trusted cutover condition',async()=>{
 assert.equal(await createLegacyProfileDrainCheck({readCutoverEvidence:async()=>complete})(),true);
 for(const key of Object.keys(complete)){
  for(const value of [false,undefined,'true',1]){
   assert.equal(await createLegacyProfileDrainCheck({readCutoverEvidence:async()=>({...complete,[key]:value})})(),false);
  }
 }
 assert.equal(await createLegacyProfileDrainCheck({readCutoverEvidence:async()=>null})(),false);
 assert.equal(await createLegacyProfileDrainCheck({readCutoverEvidence:async()=>{throw Error('unavailable')}})(),false);
 assert.throws(()=>createLegacyProfileDrainCheck());
});
