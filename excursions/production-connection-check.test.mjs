import test from 'node:test';import assert from 'node:assert/strict';import {checkProductionConnections} from './production-connection-check.mjs';import {createProductionMigrationHost} from './production-migration-host.mjs';
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_MIGRATION_ENABLED:'true',EXCURSION_STANDARD_MIGRATION_ENABLED:'true',EXCURSION_MIGRATION_EXECUTE_ENABLED:'false',EXCURSION_OWNER_EMAIL:'owner@example.test',EXCURSION_RIDER_ORIGIN:'https://example.test',SQUARE_LIVE_ACCESS_TOKEN:'test-secret',SQUARE_LIVE_API_VERSION:'2026-01-22',RELEASE_PAGES:{fetch:async()=>new Response('<html><script>window.__brcSecurePageRelease;window.__brcSecureDriverRelease</script></html>',{headers:{'Content-Type':'text/html'}})}};
test('Square connection check uses only GET locations and returns sanitized business locations',async()=>{
 let calls=0;const r=await checkProductionConnections(env,{fetcher:async(url,o)=>{calls++;assert.equal(url,'https://connect.squareup.com/v2/locations');assert.equal(o.method,'GET');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer test-secret');return Response.json({locations:[{id:'LOC1',name:'Big Red',status:'ACTIVE',currency:'USD',address:{private:'not returned'}},{id:'inactive',name:'Inactive',status:'INACTIVE',currency:'USD'}]})}});
 assert.equal(calls,1);assert.equal(r.square,'verified');assert.equal(r.pages,7);assert.deepEqual(r.locations,[{id:'LOC1',name:'Big Red'}]);assert.doesNotMatch(JSON.stringify(r),/test-secret|not returned/);
});
test('connection check refuses live payment or migration execution and sanitizes errors',async()=>{
 for(const patch of [{EXCURSION_LIVE_PAYMENT_ENABLED:'true'},{EXCURSION_MIGRATION_EXECUTE_ENABLED:'true'}])assert.deepEqual(await checkProductionConnections({...env,...patch},{fetcher:()=>assert.fail()}),{status:'unavailable'});
 const r=await checkProductionConnections(env,{fetcher:async()=>new Response('test-secret',{status:401})});assert.equal(r.square,'credential_rejected');assert.doesNotMatch(JSON.stringify(r),/test-secret/);
});
test('only owner same-origin POST can request connections; no migration action is invoked',async()=>{
 const origin=env.EXCURSION_RIDER_ORIGIN;let calls=0;
 const h=actor=>createProductionMigrationHost({origin,authenticate:async()=>actor,execute:()=>assert.fail(),checkConnections:async()=>{calls++;return {status:'connections'}}});
 const req=(headers={})=>new Request(origin+'/secure-admin/migration',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify({action:'connections'})});
 const owner={role:'owner',id:env.EXCURSION_OWNER_EMAIL};assert.equal((await h(null)(req(),env)).status,401);assert.equal((await h(owner)(req({'Sec-Fetch-Site':'cross-site'}),env)).status,404);assert.equal((await h(owner)(req(),env)).status,200);assert.equal(calls,1);
});
