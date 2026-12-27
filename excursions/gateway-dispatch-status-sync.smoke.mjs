import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const src=await fs.readFile(process.env.BRC_DISPATCH_MODULE_PATH || new URL('./dispatch-automation.local.mjs',import.meta.url),'utf8');
const mod=await import('data:text/javascript;base64,'+Buffer.from(src.replace("import { WorkflowEntrypoint } from 'cloudflare:workers';","class WorkflowEntrypoint {}")).toString('base64'));
const {DispatchAutomation,syncWorkflowStatusReceipt}=mod;
const stamp='2026-12-27T19:01:00Z';
const step={do:async(_n,_c,fn)=>fn()};
function fixture({initial='offline',sync='updated',effective,putOk=true,readMismatch=false,receiptMismatch=false,throwRpc=false,flag='true'}={}){
 let publicStatus=initial,raw=initial,calls=[],events=[];
 const wf=new DispatchAutomation();
 wf.env={BRC_SONA_SYNC_ENABLED:flag,SONA_AVAILABILITY_RPC:{recordStatus:async event=>{events.push(event);if(throwRpc)throw Error('unavailable');if(['updated','unchanged'].includes(sync))publicStatus=effective??event.status;return {status:sync,effectiveStatus:effective??event.status};}}};
 wf.call=async(url,method,body,auth)=>{calls.push({url,method,body,auth});assert.equal(auth,'valid');if(url.endsWith('/push'))return Response.json({ok:true});
 if(method==='PUT'){if(!putOk)return Response.json({ok:false},{status:403});raw=body.status;if(flag!=='true')publicStatus=raw;return Response.json({ok:true,status:{status:receiptMismatch?'offline':raw,lastUpdated:stamp}});}
 return Response.json({status:readMismatch?'offline':publicStatus});};
 return {wf,calls,events};
}
for(const status of ['online','away','offline']) test('setStatus '+status+' sync and verify',async()=>{const f=fixture();const out=await f.wf.run({payload:{operation:'setStatus',status}},step);assert.equal(out.ok,true);assert.equal(out.verified,true);assert.deepEqual(f.events,[{status,eventAt:Date.parse(stamp)}]);assert.equal(f.calls.filter(x=>x.url.endsWith('/push')).length,0);});
for(const [name,opts] of [['receipt mismatch',{receiptMismatch:true}],['stale',{sync:'stale'}],['retry pending',{sync:'retry-pending'}],['RPC throws',{throwRpc:true}],['cutoff mismatch',{effective:'offline'}],['public read mismatch',{readMismatch:true}],['PUT denied',{putOk:false}]])test('setStatus refuses unverified '+name,async()=>{const f=fixture(opts);const out=await f.wf.run({payload:{operation:'setStatus',status:'away'}},step);assert.equal(out.ok,false);assert.equal(f.calls.filter(x=>x.url.endsWith('/push')).length,0);if(opts.putOk===false||opts.receiptMismatch)assert.equal(f.events.length,0);});
test('bringOnline synchronizes then validates then sends one notification',async()=>{const f=fixture();const out=await f.wf.run({payload:{operation:'bringOnline'}},step);assert.equal(out.ok,true);assert.equal(f.events.length,1);assert.equal(f.calls.filter(x=>x.url.endsWith('/push')).length,1);});
test('bringOnline suppresses notification when sync fails',async()=>{const f=fixture({sync:'retry-pending'});const out=await f.wf.run({payload:{operation:'bringOnline'}},step);assert.equal(out.ok,false);assert.equal(f.calls.filter(x=>x.url.endsWith('/push')).length,0);});
test('bringOnline preserves existing no duplicate notification',async()=>{const f=fixture({initial:'online'});const out=await f.wf.run({payload:{operation:'bringOnline'}},step);assert.equal(out.ok,true);assert.equal(f.events.length,0);assert.equal(f.calls.filter(x=>x.url.endsWith('/push')).length,0);});
test('feature disabled preserves legacy save; public readback still required',async()=>{const f=fixture({flag:'false'});const out=await f.wf.run({payload:{operation:'setStatus',status:'away'}},step);assert.equal(out.ok,true);assert.equal(f.events.length,0);});
test('invalid status does not make any call',async()=>{const f=fixture();await assert.rejects(()=>f.wf.run({payload:{operation:'setStatus',status:'bad'}},step));assert.equal(f.calls.length,0);assert.equal(f.events.length,0);});
test('unrelated getTicker remains read only',async()=>{const f=fixture();const out=await f.wf.run({payload:{operation:'getTicker'}},step);assert.equal(out.ok,true);assert.equal(f.events.length,0);assert.equal(f.calls.filter(x=>x.method!=='GET').length,0);});
