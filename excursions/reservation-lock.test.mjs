import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ReservationLock} from './reservation-lock.mjs';

// Real SQLite queries and transactions, using a Node adapter for the DO storage API.
// Does not simulate Cloudflare input/output gates or distributed runtime behavior.
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const storage={
    sql:{exec(query,...args){const stmt=db.prepare(query);if(/^SELECT\b/i.test(query))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]};}},
    transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}
  };
  const lock=new ReservationLock({storage});
  const run=(cmd,now=1000)=>storage.transactionSync(()=>lock.apply(cmd,now));
  return {run,lock,storage};
}
const reserve=(id,startMs,endMs,bufferMs=0)=>({action:'reserve',id,startMs,endMs,bufferMs});
test('overlapping windows rejected and adjacent windows accepted',t=>{
  const {run}=fixture(t);
  assert.equal(run(reserve('a',2000,5000)).ok,true);
  assert.equal(run(reserve('b',4999,6000)).ok,false);
  assert.equal(run(reserve('b',5000,6000)).ok,true);
});
test('competing simultaneous request handlers allow one overlapping hold',async t=>{
  const {lock}=fixture(t);const now=Date.now();
  const request=id=>new Request('https://internal.invalid/',{method:'POST',body:JSON.stringify({action:'hold',id,startMs:now+60000,endMs:now+180000,expiresMs:now+30000})});
  const responses=await Promise.all([lock.fetch(request('a')),lock.fetch(request('b'))]);
  assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);
});
test('expired hold releases window and cannot confirm',t=>{
  const {run}=fixture(t);
  assert.equal(run({...reserve('a',2000,5000),action:'hold',expiresMs:1500}).ok,true);
  assert.equal(run({action:'confirm',id:'a'},1500).ok,false);
  assert.equal(run(reserve('b',2000,5000),1500).ok,true);
});
test('active ride protects overtime while allowing unrelated future bookings before overrun',t=>{
  const {run}=fixture(t);
  assert.equal(run(reserve('a',2000,5000)).ok,true);
  assert.equal(run({action:'start',id:'a'},2000).ok,true);
  assert.equal(run(reserve('b',6000,8000),3000).ok,true);
  assert.equal(run({action:'extend',id:'a',endMs:6500},3000).ok,false);
  assert.equal(run({action:'start',id:'b'},6000).ok,false);
  assert.equal(run(reserve('c',9000,10000),6000).ok,false);
});
test('post-trip buffer blocks start until expiry',t=>{
  const {run}=fixture(t);
  assert.equal(run(reserve('a',2000,5000,500)).ok,true);
  assert.equal(run(reserve('b',5000,8000)).ok,true);
  assert.equal(run({action:'start',id:'a'},2000).ok,true);
  assert.equal(run({action:'finish',id:'a'},5100).ok,true);
  assert.equal(run({action:'start',id:'b'},5599).ok,false);
  assert.equal(run({action:'start',id:'b'},5600).ok,true);
});
test('confirmed cancellation releases window; active cancellation rejected',t=>{
  const {run}=fixture(t);
  assert.equal(run(reserve('a',2000,5000)).ok,true);
  assert.equal(run({action:'cancel',id:'a'}).ok,true);
  assert.equal(run(reserve('b',2000,5000)).ok,true);
  assert.equal(run({action:'start',id:'b'},2000).ok,true);
  assert.equal(run({action:'cancel',id:'b'},3000).ok,false);
});
test('object reconstruction preserves existing reservations in storage',t=>{
  const {run,storage}=fixture(t);
  assert.equal(run(reserve('a',2000,5000)).ok,true);
  const rebuilt=new ReservationLock({storage});
  assert.equal(storage.transactionSync(()=>rebuilt.apply(reserve('b',3000,4000),1000)).ok,false);
});
