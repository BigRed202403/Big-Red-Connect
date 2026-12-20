import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {createLegacyBookingsFence} from './legacy-bookings-fence.mjs';
import {readPrivateStandardBookingSnapshot,standardSnapshotDigest,prepareStandardBookingMigration} from './standard-booking-migration.mjs';
import {BookingCoordinator} from './booking-coordinator.mjs';
const now=100000,owner='rider-a',window={startMs:now+60000,endMs:now+3600000,bufferMs:300000};
const booking=(id,status)=>({id,status,type:'RESERVATION',scheduledFor:'2026-01-01T00:00:00.000Z',rider:{riderId:owner,phone:'4055550100'},pickup:{address:'Example A'},dropoff:{address:'Example B'}});
const source=[booking('accepted','ACCEPTED'),booking('closed','COMPLETED')];
async function plan(records=source,patch={}){
 const digest=await standardSnapshotDigest(records);const evidence={legacyIngressBlocked:true,directIngressBlocked:true,allLegacyWritersStopped:true,outstandingWritesDrained:true,sourceSnapshotVerified:true,sourceDigest:digest};
 return prepareStandardBookingMigration({readEvidence:async()=>evidence,readSnapshot:async()=>({complete:true,digest,records}),resolveReviewedOwner:async b=>b.id==='accepted'?{riderId:owner,attested:true}:null,resolveWindow:async()=>window,now,...patch});
}
function coordinator(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());const storage={sql:{exec(q,...args){const x=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>x.all(...args)};x.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};return {db,lock:new BookingCoordinator({storage})}}
test('whole legacy booking fence blocks all paths unless explicitly legacy',async()=>{
 let seen=0;const f=createLegacyBookingsFence(async()=>{seen++;return new Response('legacy')});
 for(const mode of [undefined,'fenced','migration'])for(const method of ['GET','POST','PUT','DELETE','OPTIONS'])assert.equal((await f(new Request('https://legacy.test/api/bookings/any',{method}),{LEGACY_BOOKINGS_MODE:mode})).status,503);
 assert.equal(seen,0);assert.equal((await f(new Request('https://legacy.test/'),{LEGACY_BOOKINGS_MODE:'legacy'})).status,200);assert.equal(seen,1);
});
test('private snapshot pagination checks missing records, keys and limits',async()=>{
 const kv={list:async({cursor})=>cursor?{keys:[{name:'booking:closed'}],list_complete:true}:{keys:[{name:'booking:accepted'}],list_complete:false,cursor:'next'},get:async k=>JSON.stringify(source.find(x=>'booking:'+x.id===k))};
 const s=await readPrivateStandardBookingSnapshot(kv);assert.equal(s.complete,true);assert.equal(s.records.length,2);assert.equal(s.digest,await standardSnapshotDigest(source.slice().reverse()));
 await assert.rejects(readPrivateStandardBookingSnapshot(kv,{maxRecords:1}));
 await assert.rejects(readPrivateStandardBookingSnapshot({...kv,get:async()=>null}));
});
test('migration refuses unverified evidence, active driving, unresolved pending owner and changed digest',async()=>{
 assert.equal((await plan(source,{readEvidence:async()=>({})})).ready,false);
 assert.equal((await plan([booking('accepted','PICKED_UP')])).ready,false);
 assert.equal((await plan(source,{resolveReviewedOwner:async()=>null})).ready,false);
 assert.equal((await plan(source,{readSnapshot:async()=>({complete:true,digest:'a'.repeat(64),records:source})})).ready,false);
 const p=await plan();assert.equal(p.ready,true);assert.deepEqual(p.counts,{records:2,accepted:1,unassignedClosed:1});
});
test('migration imports records and accepted dispatch slots atomically; closed unresolved history is private',async t=>{
 const {db,lock}=coordinator(t),p=await plan();
 assert.deepEqual(await lock.importLegacyStandardSnapshot(p,now),{status:'imported',records:2,accepted:1});
 assert.deepEqual(await lock.importLegacyStandardSnapshot(p,now),{status:'already-imported',records:2,accepted:1});
 assert.equal(lock.listOwnedStandard(owner).length,1);assert.equal(lock.readOwnedStandard(owner,'closed'),null);
 assert.equal(lock.listDriverStandard({id:'owner@example.test',role:'owner'}).length,2);
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,1);
 assert.equal(db.prepare('SELECT record FROM booking_projection').get().record.includes('4055550100'),false);
 await assert.rejects(lock.importLegacyStandardSnapshot({...p,planDigest:'b'.repeat(64)},now));
});
test('migration rolls back entire import when shared dispatch slot conflicts or write fails',async t=>{
 const {db,lock}=coordinator(t),p=await plan();
 assert.equal(lock.execute({id:'other',action:'standard_reserve',commandId:'other',expectedRevision:0,input:window},now).ok,true);
 await assert.rejects(lock.importLegacyStandardSnapshot(p,now));
 assert.equal(db.prepare('SELECT count(*) AS n FROM standard_rider_records').get().n,0);
 assert.equal(db.prepare('SELECT count(*) AS n FROM standard_rider_migration').get().n,0);
 assert.equal(lock.execute({id:'other',action:'standard_cancel',commandId:'cancel',expectedRevision:1,input:{}},now).ok,true);
 db.exec("CREATE TRIGGER migration_fail BEFORE INSERT ON standard_rider_records WHEN NEW.id='closed' BEGIN SELECT RAISE(ABORT,'injected'); END");
 await assert.rejects(lock.importLegacyStandardSnapshot(p,now));
 assert.equal(db.prepare('SELECT count(*) AS n FROM standard_rider_records').get().n,0);
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,0);
});
