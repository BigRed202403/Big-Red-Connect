import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,writeFile,copyFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {applySmsEpoch,claimSms,smsRecipientDigest} from './sms-durable-claims.mjs';
import {createQuoSmsAdapter} from './sms-quo-adapter.mjs';
import {FALLBACK_TEXT} from './sms-fallback.mjs';
import * as patch from './patch-sms-runtime.mjs';
const time=1700000000000,phone='+14055550101',businessPhone='+14055550102',inboxId='PNtest';
test('epoch persists away/offline and resets after online',()=>{
 const s={eventAt:time};const first=applySmsEpoch(s,{routing:'off-duty'});
 assert.ok(first);assert.equal(applySmsEpoch(s,{routing:'off-duty'}),first);
 assert.equal(applySmsEpoch(s,{routing:'on-duty'}),null);
 assert.notEqual(applySmsEpoch(s,{routing:'off-duty'}),first);
 assert.equal(applySmsEpoch({eventAt:0},{routing:'off-duty'}),null)
});
test('durable claims use period and event replay; no raw phone',async()=>{
 const m=new Map(),storage={get:k=>m.get(k),put:(k,v)=>m.set(k,structuredClone(v))};
 const key=await smsRecipientDigest('mock-secret',phone);assert.match(key,/^[a-f0-9]{64}$/);
 assert.equal(await claimSms(storage,{key,epoch:'one',eventId:'ACtest1'},'one',time),true);
 assert.equal(await claimSms(storage,{key,epoch:'one',eventId:'ACtest2'},'one',time),false);
 assert.equal(await claimSms(storage,{key,epoch:'two',eventId:'ACtest1'},'two',time),false);
 assert.equal(await claimSms(storage,{key,epoch:'two',eventId:'ACtest2'},'two',time),true);
 assert.equal(await claimSms(storage,{key,epoch:'three',eventId:'ACtest3'},'two',time),false);
 assert.ok(!JSON.stringify([...m]).includes(phone))
});
test('malformed stored claim state fails closed',async()=>{
 await assert.rejects(claimSms({get:()=>({}),put:()=>assert.fail()}, {key:'a'.repeat(64),epoch:'one',eventId:'ACtest1'},'one',time))
});
function quo(response){const requests=[];return {requests,adapter:createQuoSmsAdapter({apiKey:'mock',inboxId,businessPhone,now:()=>time,fetcher:async(url,opts)=>{requests.push({url,opts});return response}})}}
function history(m){return Response.json({data:m,nextCursor:null})}
const message={phoneNumberId:inboxId,direction:'outgoing',from:businessPhone,to:[phone],createdAt:new Date(time-60000).toISOString()};
test('Quo recent response blocks',async()=>{const {adapter,requests}=quo(history([message]));assert.equal(await adapter.getRecentOutbound(phone,time),true);assert.equal(new URL(requests[0].url).searchParams.get('to'),phone);assert.equal(requests[0].opts.redirect,'manual')});
test('Quo older response does not block',async()=>{const {adapter}=quo(history([{...message,createdAt:new Date(time-4*3600000).toISOString()}]));assert.equal(await adapter.getRecentOutbound(phone,time),false)});
test('Quo empty exact result allows',async()=>{const {adapter}=quo(history([]));assert.equal(await adapter.getRecentOutbound(phone,time),false)});
for(const [label,response] of [['unexpected recipient',history([{...message,to:[businessPhone]}])],['wrong inbox',history([{...message,phoneNumberId:'PNbad'}])],['missing cursor',Response.json({data:[]})],['HTTP failure',new Response('',{status:403})]])test('Quo rejects '+label,async()=>{const {adapter}=quo(response);assert.equal(await adapter.getRecentOutbound(phone,time),null)});
test('approved exact message POST remains open',async()=>{const {adapter,requests}=quo(new Response('',{status:202}));await adapter.send({to:phone,text:FALLBACK_TEXT});assert.deepEqual(JSON.parse(requests[0].opts.body),{content:FALLBACK_TEXT,from:inboxId,to:[phone]});await assert.rejects(adapter.send({to:phone,text:'other'}));assert.equal(requests.length,1)});
test('send failure throws without retry',async()=>{const {adapter,requests}=quo(new Response('',{status:500}));await assert.rejects(adapter.send({to:phone,text:FALLBACK_TEXT}));assert.equal(requests.length,1)});
const fixtures=process.env.BRC_LIVE_FIXTURE_DIR,live=process.env.BRC_LIVE_MODULE_DIR;
test('canonical SQLite reservation tests',{skip:!fixtures},async t=>{
 const tmp=await mkdtemp(join(tmpdir(),'brc-res-'));
 const db=new DatabaseSync(':memory:');
 try{
 await copyFile(join(fixtures,'verified-phone-login.mjs'),join(tmp,'verified-phone-login.mjs'));
 await copyFile(new URL('./sms-reservation-guard.mjs',import.meta.url),join(tmp,'sms-reservation-guard.mjs'));
 const {protectedSmsReservation:check}=await import(pathToFileURL(join(tmp,'sms-reservation-guard.mjs')));
 const sql={exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})};
 db.exec('CREATE TABLE standard_rider_records(record TEXT);CREATE TABLE booking_state(id TEXT,record TEXT);CREATE TABLE booking_rider_owners(booking_id TEXT,rider_id TEXT);');
 const standard=(status,p=phone)=>db.prepare('INSERT INTO standard_rider_records VALUES (?)').run(JSON.stringify({status,rider:{phone:p}}));
 await t.test('empty actual schema',()=>assert.equal(check(sql,phone,null),false));
 await t.test('unassigned accepted standard matches phone',()=>{standard('ACCEPTED',phone.slice(2));assert.equal(check(sql,phone,null),true);db.exec('DELETE FROM standard_rider_records')});
 await t.test('unrelated active ride does not block',()=>{standard('PICKED_UP',businessPhone);assert.equal(check(sql,phone,null),false);db.exec('DELETE FROM standard_rider_records')});
 await t.test('malformed active record blocks',()=>{standard('ACCEPTED','');assert.equal(check(sql,phone,null),null);db.exec('DELETE FROM standard_rider_records')});
 await t.test('confirmed excursion matches canonical identity',()=>{db.prepare('INSERT INTO booking_state VALUES (?,?)').run('b',JSON.stringify({kind:'excursion',status:'confirmed'}));db.prepare('INSERT INTO booking_rider_owners VALUES (?,?)').run('b','rider-abc');assert.equal(check(sql,phone,'rider-abc'),true);assert.equal(check(sql,phone,'rider-other'),false);assert.equal(check(sql,phone,null),null)});
 }finally{db.close();await rm(tmp,{recursive:true,force:true})}
});
test('actual runtime patch anchors and syntax',{skip:!live},async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'brc-patch-'));
 try{
 for(const [w,n,fn] of [
 ['quo-sms','availability-coordinator.mjs',patch.patchAvailabilityCoordinator],['quo-sms','availability-runtime.mjs',patch.patchAvailabilityRuntime],
 ['bigred-admin-gateway','private-routing-entrypoint.mjs',patch.patchPrivateGateway],
 ['bigred-secure-production-candidate','production-rider-auth.mjs',patch.patchRiderAuth],['bigred-secure-production-candidate','production-worker.mjs',patch.patchBookingRuntime]]){
 const output=fn(await readFile(join(live,w,n),'utf8'));const file=join(tmp,n);await writeFile(file,output);const check=spawnSync(process.execPath,['--check',file]);assert.equal(check.status,0,check.stderr.toString())
 }
 }finally{await rm(tmp,{recursive:true,force:true})}
});
test('patched live coordinator maintains epoch and serializes durable claims',{skip:!live},async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'brc-coordinator-'));
 try{
 await writeFile(join(tmp,'availability-coordinator.mjs'),patch.patchAvailabilityCoordinator(await readFile(join(live,'quo-sms','availability-coordinator.mjs'),'utf8')));
 await copyFile(join(live,'quo-sms','sona-availability.mjs'),join(tmp,'sona-availability.mjs'));
 await copyFile(new URL('./sms-durable-claims.mjs',import.meta.url),join(tmp,'sms-durable-claims.mjs'));
 const {AvailabilityCoordinator}=await import(pathToFileURL(join(tmp,'availability-coordinator.mjs')));
 const map=new Map();let clock=Date.parse('2026-12-23T03:00:00Z');
 const c=new AvailabilityCoordinator({storage:{get:async k=>map.get(k),put:async(k,v)=>map.set(k,structuredClone(v)),setAlarm:async()=>{},deleteAlarm:async()=>{}},sync:async()=>({status:'unchanged'}),now:()=>clock});
 assert.equal((await c.smsDuty()).offDutyEpoch,null);
 await c.recordStatus({status:'online',mode:'driving',eventAt:clock});
 assert.equal((await c.smsDuty()).routing,'on-duty');
 clock+=1000;await c.recordStatus({status:'away',eventAt:clock});
 const away=await c.smsDuty();assert.ok(away.offDutyEpoch);
 clock+=1000;await c.recordStatus({status:'offline',eventAt:clock});
 const offline=await c.smsDuty();assert.equal(offline.offDutyEpoch,away.offDutyEpoch);
 const claims=await Promise.all([c.smsClaim({key:'a'.repeat(64),epoch:offline.offDutyEpoch,eventId:'ACmock1'}),c.smsClaim({key:'a'.repeat(64),epoch:offline.offDutyEpoch,eventId:'ACmock2'})]);
 assert.deepEqual(claims.sort(),[false,true]);
 clock+=1000;await c.recordStatus({status:'online',mode:'driving',eventAt:clock});
 assert.equal((await c.smsDuty()).offDutyEpoch,null);
 clock=Date.parse('2026-12-23T10:00:01Z'); // 4 AM Chicago, before alarm runs
 const expired=await c.smsDuty();assert.equal(expired.routing,'off-duty');assert.ok(expired.offDutyEpoch);assert.notEqual(expired.offDutyEpoch,offline.offDutyEpoch);
 assert.equal(await c.smsClaim({key:'a'.repeat(64),epoch:offline.offDutyEpoch,eventId:'ACmock3'}),false);
 assert.equal(await c.smsClaim({key:'a'.repeat(64),epoch:expired.offDutyEpoch,eventId:'ACmock3'}),true);
 }finally{await rm(tmp,{recursive:true,force:true})}
});
