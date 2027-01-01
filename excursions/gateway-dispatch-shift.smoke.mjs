import test from 'node:test';import assert from 'node:assert/strict';
import {DispatchAutomation,syncWorkflowStatusReceipt} from './dispatch-automation.local.mjs';
const eventAt=Date.parse('2030-01-01T05:46:00Z'), cutoff=Date.parse('2030-01-01T10:00:00Z'),receipt={ok:true,status:{status:'online',lastUpdated:new Date(eventAt).toISOString()}};
const result={status:'updated',effectiveStatus:'online',operatingMode:'driving',shiftExpiresAt:cutoff};
function fixture(prev,r){
 const g=new DispatchAutomation(),calls=[];
 g.env={BRC_SONA_SYNC_ENABLED:'true',SONA_AVAILABILITY_RPC:{recordStatus:async e=>{assert.deepEqual(e,{status:'online',eventAt,mode:'driving'});return r}}};
 g.call=async(url,method,body)=>{calls.push([url,method,body]);if(url.endsWith('/push'))return Response.json({ok:true});if(method==='PUT')return Response.json(receipt);return Response.json({status:calls.length===1?prev:'online'})};
 return {g,calls,step:{do:async(n,c,fn)=>fn()}};
}
test('explicit driving shift requires positive mode and future expiry evidence',async()=>{
 for(const r of [{...result,operatingMode:'non-driving'},{...result,shiftExpiresAt:null},{...result,shiftExpiresAt:eventAt},{...result,status:'retry-pending'}]){
  assert.equal((await syncWorkflowStatusReceipt({BRC_SONA_SYNC_ENABLED:'true',SONA_AVAILABILITY_RPC:{recordStatus:async()=>r}},receipt,'online','driving')).ok,false);
 }
 assert.equal((await syncWorkflowStatusReceipt({BRC_SONA_SYNC_ENABLED:'true',SONA_AVAILABILITY_RPC:{recordStatus:async()=>result}},receipt,'online','driving')).ok,true);
});
test('bringOnline returns verified Sona mode and overnight expiration, never sends a duplicate push',async()=>{
 for(const prev of ['offline','online']){
  const {g,calls,step}=fixture(prev,result);const o=await g.run({payload:{operation:'bringOnline',mode:'driving'}},step);
  assert.equal(o.ok,true);assert.equal(o.status.sonaOperatingMode,'driving');assert.equal(o.status.sonaShiftExpiresAt,cutoff);assert.equal(o.status.changed,prev!=='online');
  assert.equal(calls.filter(c=>c[1]==='PUT').length,1);assert.equal(calls.filter(c=>c[0].endsWith('/push')).length,prev==='online'?0:1);
 }
});
test('wrong Sona mode does not get reported as successful or publish a LIVE push',async()=>{
 const {g,calls,step}=fixture('offline',{...result,operatingMode:'non-driving'});
 const o=await g.run({payload:{operation:'bringOnline',mode:'driving'}},step);
 assert.equal(o.ok,false);assert.equal(o.status.verified,false);assert.equal(calls.filter(c=>c[0].endsWith('/push')).length,0);
});
