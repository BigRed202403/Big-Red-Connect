import test from 'node:test';import assert from 'node:assert/strict';
import {DispatchAutomation} from './dispatch-automation.local.mjs';
test('provider inspection is exact Workflow-only read, explicit flag and bounded timeout',async()=>{
 const w=new DispatchAutomation();let reads=0;w.env={DISPATCH_BOOKINGS:{fetch:async(url,o)=>{
  reads++;const u=new URL(url);assert.equal(o.method,'GET');assert.equal(u.pathname,'/api/driver/bookings');assert.equal(u.searchParams.get('scope'),'venueStatus');assert.equal(u.searchParams.get('provider'),'verify');assert.equal(u.searchParams.get('query'),'fixture-venue');assert.equal(u.searchParams.get('periodStart'),'2026-12-28');return Response.json({status:'ok',providerEvidence:{status:'provider_verified'}})
 }}};
 const step={do:async(n,c,f)=>{assert.equal(c.timeout,'60 seconds');assert.equal(c.retries.limit,0);return f()}};
 const req={operation:'venueStatus',query:{query:'fixture-venue',periodStart:'2026-12-28',provider:'verify'}};
 assert.equal((await w.run({payload:req},step)).ok,true);
 for(const q of [{...req.query,provider:'write'},{...req.query,customerId:'forged'},{...req.query,sql:'SELECT *'}])assert.equal((await w.run({payload:{...req,query:q}},step)).status,400);
 assert.equal(reads,1);
});
