import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {AvailabilityCoordinator} from './availability-coordinator.mjs';
import {projectPublicStatus} from './public-status-projection.mjs';
const src=await fs.readFile(process.env.BRC_DISPATCH_MODULE_PATH||new URL('./dispatch-automation.local.mjs',import.meta.url),'utf8');
const {DispatchAutomation}=await import('data:text/javascript;base64,'+Buffer.from(src.replace("import { WorkflowEntrypoint } from 'cloudflare:workers';","class WorkflowEntrypoint {}")).toString('base64'));
const step={do:async(_n,_o,fn)=>fn()};
const date=s=>Date.parse(s);
async function fixture(){
 let now=date('2026-12-27T19:00:00Z'),raw,calls=[],events=[],plans=[],mem=new Map();
 const storage={get:async k=>structuredClone(mem.get(k)),put:async(k,v)=>mem.set(k,structuredClone(v)),setAlarm:async()=>{},deleteAlarm:async()=>{}};
 const c=new AvailabilityCoordinator({storage,now:()=>now,sync:async p=>{plans.push(p);return {status:'unchanged'}}});
 await c.recordStatus({status:'away',mode:'non-driving',eventAt:now});
 raw={status:'away',lastUpdated:new Date(now).toISOString()};
 now=date('2026-12-30T20:28:30Z');await c.alarm();
 const wf=new DispatchAutomation();
 wf.env={BRC_SONA_SYNC_ENABLED:'true',SONA_AVAILABILITY_RPC:{recordStatus:e=>{events.push(e);return c.recordStatus(e)}}};
 wf.call=async(url,method,body,auth)=>{assert.equal(auth,'valid');calls.push({url,method,body});
 if(url.endsWith('/push'))return Response.json({ok:true});
 if(method==='PUT'){assert.deepEqual(Object.keys(body),['status']);raw={status:body.status,lastUpdated:new Date(now).toISOString()};return Response.json({ok:true,status:raw});}
 return Response.json(await projectPublicStatus(raw,{BRC_SONA_PUBLIC_STATUS_ENABLED:'true',SONA_PUBLIC_STATUS_RPC:{publicStatus:r=>c.publicStatus(r)}}));};
 return {wf,c,calls,events,plans,advance:ms=>{now+=ms},setNow:t=>{now=date(t)},read:()=>c.publicStatus(raw)};
}
const run=(f,params)=>f.wf.run({payload:params},step);
test('reproduces Dec 30: accepted away, unchanged Quo, expired shift offline',async()=>{const f=await fixture();const r=await run(f,{operation:'setStatus',status:'away'});assert.equal(r.ok,false);assert.equal(r.sonaSync,'unchanged');assert.equal(r.effectiveStatus,'offline');assert.equal(r.sonaShiftExpiresAt,null);assert.equal((await f.read()).status,'offline');});
test('explicit non-driving shift repairs expired away with exact receipt and off-duty Quo',async()=>{const f=await fixture();const r=await run(f,{operation:'setStatus',status:'away',mode:'non-driving'});assert.equal(r.ok,true);assert.equal(r.verified,true);assert.equal(r.effectiveStatus,'away');assert.equal(r.sonaShiftExpiresAt,date('2026-12-31T05:00:00Z'));assert.equal(f.events[0].mode,'non-driving');assert.equal((await f.c.inspect()).routing,'off-duty');assert.ok(Object.values(f.plans.at(-1).businessHours.schedule).every(v=>v===null));assert.equal((await f.read()).status,'away');});
test('same mode and ordinary status changes do not extend active shift',async()=>{const f=await fixture();let r=await run(f,{operation:'setStatus',status:'away',mode:'non-driving'});const expiry=r.sonaShiftExpiresAt;f.advance(10000);r=await run(f,{operation:'setStatus',status:'away',mode:'non-driving'});assert.equal(r.sonaShiftExpiresAt,expiry);f.advance(10000);r=await run(f,{operation:'setStatus',status:'away'});assert.equal(r.sonaShiftExpiresAt,expiry);});
test('non-driving cutoff stays offline; no implicit reopening',async()=>{const f=await fixture();f.setNow('2026-12-31T05:01:00Z');const r=await run(f,{operation:'setStatus',status:'away',mode:'non-driving'});assert.equal(r.ok,false);assert.equal((await f.read()).status,'offline');});
test('expired explicit driving shift goes online then only one push',async()=>{const f=await fixture();const r=await run(f,{operation:'bringOnline',mode:'driving'});assert.equal(r.ok,true);assert.equal(f.calls.filter(x=>x.url.endsWith('/push')).length,1);f.advance(10000);const again=await run(f,{operation:'bringOnline',mode:'driving'});assert.equal(again.ok,true);assert.equal(f.calls.filter(x=>x.url.endsWith('/push')).length,1);});
for(const payload of [{operation:'setStatus',status:'offline',mode:'driving'},{operation:'setStatus',status:'away',mode:'bogus'},{operation:'setStatus',status:'away',mode:null},{operation:'bringOnline',mode:'bogus'}])test('mode validation before calls '+JSON.stringify(payload),async()=>{const f=await fixture();await assert.rejects(()=>run(f,payload));assert.equal(f.calls.length,0);assert.equal(f.events.length,0);});
test('public exact receipt remains fail closed',async()=>{const f=await fixture();await run(f,{operation:'setStatus',status:'away',mode:'non-driving'});assert.equal((await f.c.publicStatus({status:'away',lastUpdated:'2026-12-27T19:00:00Z'})).status,'offline');});
