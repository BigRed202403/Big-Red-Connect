import test from 'node:test';
import assert from 'node:assert/strict';
import {AvailabilityCoordinator} from '../workers/quo-sms/availability-coordinator.mjs';
import {morningWindow} from '../workers/quo-sms/sona-availability.mjs';
import {projectPublicStatus} from '../workers/status-updater/public-status-projection.mjs';
const ms=Date.parse;
function fixture(at='2026-12-31T13:50:00Z',enabled=true){
 let t=ms(at),alarm=null,syncs=0;const map=new Map();
 const storage={get:k=>map.get(k),put:(k,v)=>map.set(k,structuredClone(v)),setAlarm:async x=>{alarm=x},deleteAlarm:async()=>{alarm=null}};
 const c=new AvailabilityCoordinator({storage,morningEnabled:enabled,now:()=>t,sync:async()=>{syncs++;return {status:'unchanged'}},verifyReservation:async id=>({bookingId:id,startsAt:ms('2026-12-31T13:45:00Z'),endsAt:ms('2026-12-31T15:00:00Z')})});
 return {c,now:()=>t,set:s=>{t=ms(s)},receipt:(status='offline')=>({status,lastUpdated:new Date(t).toISOString()}),setStatus:(status,mode)=>c.recordStatus({status,mode,eventAt:t}),get alarm(){return alarm},get syncs(){return syncs}};
}
test('08:00 Central window uses CST, CDT, DST transition days, new year and bounded delayed execution',()=>{
 for(const [iso,expected] of [
 ['2026-12-31T13:59:59Z',null],['2026-12-31T14:00:00Z','2026-12-31T14:00:00Z'],
 ['2027-01-01T14:59:59Z','2027-01-01T14:00:00Z'],['2027-01-01T15:15:00Z','2027-01-01T14:00:00Z'],['2027-01-01T16:00:00Z',null],
 ['2027-03-14T13:00:00Z','2027-03-14T13:00:00Z'],['2027-11-07T14:00:00Z','2027-11-07T14:00:00Z'],
 ['2027-07-01T13:00:00Z','2027-07-01T13:00:00Z']])assert.equal(morningWindow(ms(iso)),expected===null?null:ms(expected));
});
test('offline morning transition is serialized, idempotent, and expires 11 PM Central without extending cutoff',async()=>{
 const f=fixture();await f.setStatus('offline',null);const receipt=f.receipt();
 f.set('2026-12-31T14:15:00Z');const r=await Promise.all([f.c.morningTransition(),f.c.morningTransition()]);
 assert.deepEqual(r.map(x=>x.status),['unchanged','duplicate']);assert.equal(r[0].effectiveStatus,'away');assert.equal(r[0].operatingMode,'non-driving');assert.equal(r[0].routing,'off-duty');
 assert.equal(r[0].shiftExpiresAt,ms('2027-01-01T05:00:00Z'));assert.equal(f.alarm,ms('2027-01-01T05:00:00Z'));
 assert.deepEqual(await f.c.publicStatus(receipt),{status:'away',morning:true,effectiveAt:ms('2026-12-31T14:00:00Z')});
 assert.deepEqual(await f.c.publicStatus({...receipt,lastUpdated:'2026-12-31T14:14:00Z'}),{status:'offline'});
 f.set('2027-01-01T05:00:00Z');assert.deepEqual(await f.c.publicStatus(receipt),{status:'offline'});assert.equal((await f.c.smsDuty()).routing,'off-duty');
});
test('manual decision after morning beats automation and does not re-open after explicit Offline',async()=>{
 const f=fixture();await f.setStatus('offline',null);f.set('2026-12-31T14:05:00Z');await f.c.morningTransition();
 f.set('2026-12-31T14:06:00Z');await f.setStatus('offline',null);assert.equal((await f.c.morningTransition()).status,'newer-or-unknown-receipt');
 assert.deepEqual(await f.c.publicStatus(f.receipt()),{status:'offline'});
 const g=fixture();await g.setStatus('offline',null);g.set('2026-12-31T14:01:00Z');await g.setStatus('offline',null);g.set('2026-12-31T14:10:00Z');assert.equal((await g.c.morningTransition()).status,'newer-or-unknown-receipt');
});
test('morning does not change an active shift or an approved confirmed reservation',async()=>{
 const f=fixture();await f.setStatus('online','driving');f.set('2026-12-31T14:10:00Z');assert.equal((await f.c.morningTransition()).status,'protected');assert.equal((await f.c.inspect()).operatingMode,'driving');
 const g=fixture('2026-12-31T05:00:00Z');await g.setStatus('online','driving');g.set('2026-12-31T10:00:00Z');assert.equal((await g.c.inspect()).effectiveStatus,'offline');
 g.set('2026-12-31T13:50:00Z');await g.c.approveReservation('booking1');g.set('2026-12-31T14:05:00Z');assert.equal((await g.c.morningTransition()).status,'protected');
});
test('expired overnight shift may start a new non-driving morning and later manual mode selection wins',async()=>{
 const f=fixture('2026-12-31T05:00:00Z');await f.setStatus('online','driving');
 f.set('2026-12-31T10:05:00Z');assert.equal((await f.c.inspect()).effectiveStatus,'offline');
 f.set('2026-12-31T14:01:00Z');assert.equal((await f.c.morningTransition()).effectiveStatus,'away');
 f.set('2026-12-31T14:05:00Z');await f.setStatus('online','driving');assert.equal((await f.c.inspect()).operatingMode,'driving');assert.equal((await f.c.inspect()).effectiveStatus,'online');
});
test('unknown receipt, disabled flag and late execution fail closed',async()=>{
 const f=fixture('2026-12-31T14:10:00Z');assert.equal((await f.c.morningTransition()).status,'newer-or-unknown-receipt');
 const g=fixture('2026-12-31T13:50:00Z',false);await g.setStatus('offline');g.set('2026-12-31T14:01:00Z');assert.equal((await g.c.morningTransition()).status,'disabled');
 f.set('2026-12-31T16:01:00Z');assert.equal((await f.c.morningTransition()).status,'outside-window');
});
test('status projection permits only exact verified non-driving morning, never online or an active ride override',async()=>{
 const raw={status:'offline',online:false,message:'Offline',lastUpdated:'2026-12-30T21:27:19.698Z',activeRideId:null,vehicle:{code:'BIG_RED'}};
 const morning={status:'away',morning:true,effectiveAt:ms('2026-12-31T14:00:00Z')};
 // Date.now on CI may precede the fixed test date; use past receipt and morning instead.
 const r={...raw,lastUpdated:'2025-12-30T21:27:19.698Z'},m={...morning,effectiveAt:ms('2025-12-31T14:00:00Z')};
 const env=v=>({BRC_SONA_PUBLIC_STATUS_ENABLED:'true',SONA_PUBLIC_STATUS_RPC:{publicStatus:async receipt=>{assert.equal(receipt.lastUpdated,r.lastUpdated);return v}}});
 assert.deepEqual(await projectPublicStatus(r,env(m)),{...r,status:'away',message:'Limited Availability',lastUpdated:'2025-12-31T14:00:00.000Z'});
 for(const invalid of [{status:'online',morning:true,effectiveAt:m.effectiveAt},{status:'away'},{...m,effectiveAt:Date.now()+10000}])assert.equal((await projectPublicStatus(r,env(invalid))).status,'offline');
 assert.equal((await projectPublicStatus({...r,activeRideId:'active'},env(m))).status,'offline');
});
