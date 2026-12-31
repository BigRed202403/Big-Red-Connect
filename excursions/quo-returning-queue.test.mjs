import test from 'node:test';
import assert from 'node:assert/strict';
import {ReturningQueue,RETURNING_QUEUE_KEY,RETURNING_GRACE_MS} from '../workers/quo-sms/sms-returning-queue.mjs';
const initial=Date.parse('2026-12-31T18:00:00Z');
function setup(){
 let now=initial,alarm=null;const data=new Map();
 const storage={get:async k=>data.get(k),put:async(k,v)=>data.set(k,structuredClone(v)),setAlarm:async t=>{alarm=t},deleteAlarm:async()=>{alarm=null},getAlarm:async()=>alarm};
 const make=()=>new ReturningQueue(storage,()=>now),q=make();
 const job={id:'ACsample',eventAt:now-1000,epoch:'on-123',digest:'a'.repeat(64),recipient:'b'.repeat(64),riderId:null,businessPhone:'+12025550123'};
 return {q,make,job,data,advance:ms=>{now+=ms},getAlarm:()=>alarm};
}
test('queue is durable across restart and never sends prior to full grace; concurrent duplicate suppressed',async()=>{
 const x=setup();assert.deepEqual((await Promise.all([x.q.enqueue(x.job),x.q.enqueue(x.job)])).sort(),['duplicate','queued']);
 assert.equal(x.getAlarm(),initial+RETURNING_GRACE_MS);
 assert.equal(await x.q.enqueue({...x.job,id:'ACdifferent'}),'duplicate');
 assert.equal((await x.make().takeDue()).length,0);
 x.advance(29999);assert.equal((await x.make().takeDue()).length,0);
 x.advance(1);assert.deepEqual(await x.make().takeDue(),[{...x.job,dueAt:initial+30000}]);
 assert.deepEqual(await x.make().takeDue(),[]);assert.equal(x.getAlarm(),null);assert.deepEqual(x.data.get(RETURNING_QUEUE_KEY),[]);
});
test('late alarm drops stale work and does not send or rearm',async()=>{
 const x=setup();assert.equal(await x.q.enqueue(x.job),'queued');x.advance(300001);assert.deepEqual(await x.make().takeDue(),[]);assert.equal(x.getAlarm(),null);
});
test('queue preserves earliest deadline for multiple recipients',async()=>{
 const x=setup();await x.q.enqueue(x.job);x.advance(10000);await x.q.enqueue({...x.job,id:'ACdifferent',recipient:'c'.repeat(64)});
 assert.equal(x.getAlarm(),initial+30000);x.advance(20000);assert.equal((await x.q.takeDue()).length,1);assert.equal(x.getAlarm(),initial+40000);
});

test('drain cancels pending alarm and clears the durable queue, idempotently',async()=>{
 const x=setup();await x.q.enqueue(x.job);
 assert.deepEqual(await x.q.inspect(),{pending:1,alarmScheduled:true});
 assert.deepEqual(await x.q.drain(),{removed:1,pending:0,alarmScheduled:false});
 assert.deepEqual(await x.make().drain(),{removed:0,pending:0,alarmScheduled:false});
 x.advance(30000);assert.deepEqual(await x.make().takeDue(),[]);
});
