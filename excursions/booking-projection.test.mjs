import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {projectPending} from './booking-projection.mjs';
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE booking_projection(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, record TEXT NOT NULL)');
 const sql={exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}};
 const put=(id,rev)=>db.prepare('INSERT OR REPLACE INTO booking_projection VALUES (?,?,?)').run(id,rev,JSON.stringify({id,status:'confirmed'}));
 const pending=()=>db.prepare('SELECT * FROM booking_projection').all();
 return {sql,put,pending};
}
test('failed KV projection remains pending and retries successfully',async t=>{
 const {sql,put,pending}=fixture(t);put('a',1);
 assert.deepEqual(await projectPending(sql,{put:async()=>{throw Error('offline')}}),{written:0,failed:1});
 assert.equal(pending().length,1);
 const writes=new Map();
 assert.deepEqual(await projectPending(sql,{put:async(k,v)=>writes.set(k,v)}),{written:1,failed:0});
 assert.equal(pending().length,0);assert.equal(JSON.parse(writes.get('excursion-projection:a:1')).revision,1);
});
test('newer revision committed during KV write is not acknowledged prematurely',async t=>{
 const {sql,put,pending}=fixture(t);put('a',1);
 const writes=new Map();
 await projectPending(sql,{put:async(k,v)=>{writes.set(k,v);put('a',2)}});
 assert.equal(pending()[0].revision,2);
 await projectPending(sql,{put:async(k,v)=>writes.set(k,v)});
 assert.equal(pending().length,0);assert.equal(writes.size,2);
});
test('projection batch is bounded and invalid configuration rejected',async t=>{
 const {sql,put,pending}=fixture(t);put('a',1);put('b',1);
 await projectPending(sql,{put:async()=>{}},{limit:1});
 assert.equal(pending().length,1);
 await assert.rejects(projectPending(sql,{put:async()=>{}},{limit:0}));
});
