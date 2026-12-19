import test from 'node:test';import assert from 'node:assert/strict';import {planStandardDispatchCutover,standardDispatchTransition} from './standard-dispatch-cutover.mjs';
const now=100000,base={complete:true,mutationsFenced:true,now},w={startMs:now+60000,endMs:now+3600000,bufferMs:300000};
const booking=(id,status)=>({id,status});
test('cutover refuses incomplete snapshots, unfenced writers, active ride, unknown or conflicting slots',async()=>{
 for(const patch of [{complete:false},{mutationsFenced:false},{snapshot:[booking('a','ENROUTE')]},{snapshot:[booking('a','UNKNOWN')]},{snapshot:[booking('a','ACCEPTED'),booking('b','ACCEPTED')]}]){
  const p=await planStandardDispatchCutover({...base,snapshot:[],resolveWindow:async()=>w,...patch});assert.equal(p.ready,false);assert.deepEqual(p.commands,[]);
 }
});
test('cutover protects accepted standard bookings without copying customer or fare data',async()=>{
 const p=await planStandardDispatchCutover({...base,snapshot:[booking('requested','REQUESTED'),{...booking('a','ACCEPTED'),rider:{phone:'private'},pricing:{fare:99}},booking('done','COMPLETED')],resolveWindow:async()=>w});
 assert.equal(p.ready,true);assert.deepEqual(p.commands,[{id:'a',action:'standard_reserve',expectedRevision:0,commandId:'legacy-cutover:a',input:w}]);
});
test('standard status changes reserve, reschedule, start and safely release the shared slot',()=>{
 const go=(a,b,window)=>standardDispatchTransition({before:booking('a',a),after:booking('a',b),window,revision:1,commandId:'cmd',now});
 assert.equal(go('REQUESTED','ACCEPTED',w).action,'standard_reserve');
 assert.equal(go('ACCEPTED','ACCEPTED',w).action,'standard_reschedule');
 assert.equal(go('ACCEPTED','ENROUTE').action,'standard_start');
 assert.equal(go('ENROUTE','ARRIVED'),null);
 assert.equal(go('PICKED_UP','COMPLETED').action,'standard_finish');
 assert.equal(go('ARRIVED','CANCELLED').action,'standard_abort');
 assert.equal(go('ACCEPTED','COMPLETED').action,'standard_close');
 assert.throws(()=>go('REQUESTED','ACCEPTED'));
});
