import test from 'node:test';
import assert from 'node:assert/strict';
import {runReturningQueueControl} from './returning-queue-control.mjs';
const empty={pending:0,alarmScheduled:false,processing:false,armed:false};
test('Workflow-only control returns safe status and verified drain, excludes arbitrary data',async()=>{
 const env={BRC_SONA_PREFLIGHT_ENABLED:'true',SONA_AVAILABILITY_RPC:{returningQueueStatus:async()=>({...empty,secret:'NO'}),drainReturningQueue:async()=>({...empty,removed:2,secret:'NO'})}};
 assert.deepEqual(await runReturningQueueControl({operation:'returningQueueStatus'},env),{ok:true,...empty,drained:true});
 assert.deepEqual(await runReturningQueueControl({operation:'returningQueueDrain'},env),{ok:true,...empty,drained:true,removed:2});
 assert.equal((await runReturningQueueControl({operation:'returningQueueDrain',phone:'x'},env)).ok,false);
 assert.equal((await runReturningQueueControl({operation:'returningQueueDrain'},{...env,BRC_SONA_PREFLIGHT_ENABLED:'false'})).ok,false);
});
test('armed, in-flight, malformed results never establish drain readiness',async()=>{
 for(const result of [{ok:false,reason:'armed-or-processing'},{...empty,removed:0,armed:true},{...empty,removed:0,processing:true},{...empty,removed:0,alarmScheduled:true},{...empty,removed:0,pending:1}]){
  const env={BRC_SONA_PREFLIGHT_ENABLED:'true',SONA_AVAILABILITY_RPC:{drainReturningQueue:async()=>result}};
  assert.equal((await runReturningQueueControl({operation:'returningQueueDrain'},env)).ok,false);
 }
});
