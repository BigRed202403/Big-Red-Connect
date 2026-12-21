import test from 'node:test';import assert from 'node:assert/strict';
import {createProductionWorkerHost} from './production-worker-host.mjs';
import {productionRiderPagesReady} from './production-rider-page-release.mjs';
const origin='https://example.test';
const ready={EXCURSION_ENVIRONMENT:'production',EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED:'true',EXCURSION_REVIEWED_IDENTITY_READY:'true',EXCURSION_QUO_INBOUND_ENABLED:'true',EXCURSION_LEGACY_PROFILE_FENCED:'true',EXCURSION_TRANSACTIONAL_PROFILE_READY:'true',EXCURSION_STANDARD_BOOKINGS_READY:'true',EXCURSION_SHARED_DISPATCH_READY:'true',EXCURSION_LEGACY_BOOKINGS_FENCED:'true',EXCURSION_STANDARD_DRIVER_READY:'true',EXCURSION_STANDARD_MANUAL_READY:'true',EXCURSION_STANDARD_FALLBACK_READY:'true',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_STANDARD_SETTLEMENT_READY:'true',EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENTS_READY:'true',EXCURSION_RIDER_PAGES_READY:'true'};
function fixture(){const calls=[];const host=createProductionWorkerHost({origin,routeRiderAuth:async r=>{calls.push(['auth',new URL(r.url).pathname]);return Response.json({ok:true})},loadPage:async p=>{calls.push(['page',p]);return new Response('<!doctype html><html><head><script>existing()</script></head><body></body></html>',{headers:{'Content-Type':'text/html','ETag':'old'}})},routeDriver:async r=>{calls.push(['driver',new URL(r.url).pathname]);return Response.json({ok:true})}});return {calls,run:(p,e=ready,o=origin)=>host(new Request(o+p),e)}}
test('page release requires all gates, never silently drops to legacy when explicitly enabled',async()=>{
 const {run,calls}=fixture();assert.equal(productionRiderPagesReady(ready),true);
 for(const k of Object.keys(ready)){if(k==='EXCURSION_ENVIRONMENT'||k==='EXCURSION_RIDER_PAGES_READY')continue;const env={...ready,[k]:'false'};assert.equal(productionRiderPagesReady(env),false);assert.equal((await run('/rider/rider.html',env)).status,503);}
 assert.deepEqual(calls,[]);
 const legacy=await run('/rider/rider.html',{...ready,EXCURSION_RIDER_PAGES_READY:'false'});assert.doesNotMatch(await legacy.text(),/__brcSecurePageRelease/);
});
test('released pages inject flag before existing scripts and prohibit stale cache',async()=>{
 const {run}=fixture(),res=await run('/rider/myride.html');assert.equal(res.status,200);assert.match(await res.text(),/<head><script>window\.__brcSecurePageRelease = true;<\/script><script>existing/);assert.equal(res.headers.get('ETag'),null);assert.equal(res.headers.get('Cache-Control'),'no-store, private');
 const login=await run('/rider-login.html');assert.equal(login.status,303);assert.equal(login.headers.get('Location'),'/secure-rider/login');
});
test('production router forwards only approved routes and never private namespace paths',async()=>{
 const {run,calls}=fixture();
 assert.equal((await run('/secure-rider/bookings')).status,200);
 assert.equal((await run('/secure-rider/bookings', {...ready,EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED:'false'})).status,404);
 assert.equal((await run('/secure-admin/standard-bookings')).status,200);
 assert.equal((await run('/secure-admin/standard-bookings',{...ready,EXCURSION_LEGACY_BOOKINGS_FENCED:'false'})).status,404);
 for(const path of ['/','/finance','/owned-rider-payment','/secure-rider/identity/anything','/secure-rider/login/unknown'])assert.equal((await run(path)).status,404);
 assert.equal((await run('/secure-rider/bookings',ready,'https://other.test')).status,404);
 assert.deepEqual(calls,[['auth','/secure-rider/bookings'],['driver','/secure-admin/standard-bookings']]);
});



test('duration path reaches only rider-auth handler and remains gated',async()=>{const {run,calls}=fixture();assert.equal((await run('/secure-rider/excursions/duration')).status,200);assert.deepEqual(calls,[['auth','/secure-rider/excursions/duration']]);assert.equal((await run('/secure-rider/excursions/duration',{...ready,EXCURSION_QUO_INBOUND_ENABLED:'false'})).status,404)});
