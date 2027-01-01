import test from 'node:test';import assert from 'node:assert/strict';import {createDriverPageRelease,productionDriverPageReady} from './production-driver-page-release.mjs';
const origin='https://example.test',env={EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_SHARED_DISPATCH_READY:'true',EXCURSION_STANDARD_BOOKINGS_READY:'true',EXCURSION_LEGACY_BOOKINGS_FENCED:'true',EXCURSION_STANDARD_DRIVER_READY:'true',EXCURSION_STANDARD_MANUAL_READY:'true',EXCURSION_STANDARD_FALLBACK_READY:'true',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_STANDARD_SETTLEMENT_READY:'true',EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENTS_READY:'true',EXCURSION_TRANSACTIONAL_PROFILE_READY:'true',EXCURSION_LEGACY_PROFILE_FENCED:'true',EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED:'true',EXCURSION_REVIEWED_IDENTITY_READY:'true',EXCURSION_QUO_INBOUND_ENABLED:'true'};
test('driver console release requires authenticated owner and complete manual path',async()=>{
 let loads=0;const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:'owner'}),loadPage:async path=>{loads++;assert.ok(['/command-center.html','/admin-driver.html'].includes(path));return new Response('<html><head><script>const secure=window.__brcSecureDriverRelease===true;</script></head></html>',{headers:{'Content-Type':'text/html','ETag':'old'}})}});
 const req=new Request(origin+'/secure-admin/command-center');for(const k of Object.keys(env).filter(k=>k!=='EXCURSION_ENVIRONMENT')){const off={...env,[k]:'false'};assert.equal(productionDriverPageReady(off),false);assert.equal((await host(req,off)).status,404)}
 const res=await host(req,env);assert.equal(res.status,200);assert.match(await res.text(),/<head><script>window\.__brcSecureDriverRelease = true;<\/script>/);assert.equal(res.headers.get('ETag'),null);const fallback=await host(new Request(origin+'/secure-admin/driver'),env);assert.equal(fallback.status,200);assert.equal(loads,2);
 const denied=createDriverPageRelease({origin,authenticate:async()=>null,loadPage:()=>assert.fail()});assert.equal((await denied(req,env)).status,404);
});



test('manual excursion extension is served only to configured owner after its production gates',async()=>{
 const owner='owner@example.test',gates={...env,EXCURSION_OWNER_EMAIL:owner,EXCURSION_GENERAL_REQUEST_ENABLED:'true',EXCURSION_OWNER_REVIEW_READY:'true',EXCURSION_OPERATIONAL_TIMING_ENABLED:'true',EXCURSION_MANUAL_OWNER_ENABLED:'true',EXCURSION_MANUAL_OWNER_READY:'true',EXCURSION_REVIEWED_VENUES:JSON.stringify([{id:'test',label:'<test>',highDemandWindows:[]}])};
 const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:owner}),loadPage:async()=>new Response('<html><head><script>const secure=window.__brcSecureDriverRelease===true;</script></head><body></body></html>',{headers:{'Content-Type':'text/html'}})});
 for(const path of ['/secure-admin/driver','/secure-admin/command-center']){
  const req=new Request(origin+path);
  assert.doesNotMatch(await (await host(req,{...gates,EXCURSION_MANUAL_OWNER_READY:'false'})).text(),/mountPermanentManualExcursion/);
  const html=await (await host(req,gates)).text();assert.match(html,/mountPermanentManualExcursion/);assert.ok(!html.includes('<test>'));
 }
});

test('shared ledger marker and existing review action are gated separately from live standard payments',async()=>{
 const owner='owner@example.test',extra='GENERAL_REQUEST_ENABLED OWNER_REVIEW_READY OPERATIONAL_TIMING_ENABLED MANUAL_OWNER_ENABLED MANUAL_OWNER_READY SHARED_LEDGER_ENABLED SHARED_LEDGER_READY LIVE_REFUNDS_ENABLED'.split(' ').map(k=>'EXCURSION_'+k);
 const gates={...env,EXCURSION_OWNER_EMAIL:owner,...Object.fromEntries(extra.map(k=>[k,'true']))};
 const source='<html><head><script>const secure=window.__brcSecureDriverRelease===true;</script></head><body><script>secureDriverRelease&&b.status==="COMPLETED"?`<button type="button" class="chip" data-action="reviewPayment"`:""</script></body></html>';
 const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:owner}),loadPage:async()=>new Response(source,{headers:{'Content-Type':'text/html'}})});
 const req=new Request(origin+'/secure-admin/driver');
 const old=await(await host(req,{...gates,EXCURSION_SHARED_LEDGER_READY:'false'})).text();assert.doesNotMatch(old,/__brcSharedPaymentRelease/);assert.doesNotMatch(old,/createFinanceLoader/);assert.match(old,/b.status==="COMPLETED"/);
 const live=await(await host(req,gates)).text();assert.match(live,/__brcSharedPaymentRelease = true/);assert.match(live,/createFinanceLoader/);assert.match(live,/\["ACCEPTED".*\].includes\(b.status\)/);
});

test('authenticated deep links strip query strings without loading a page',async()=>{const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:'owner'}),loadPage:()=>assert.fail()});const r=await host(new Request(origin+'/secure-admin/command-center?utm_source=chatgpt.com'),env);assert.equal(r.status,303);assert.equal(r.headers.get('Location'),'/secure-admin/command-center');assert.equal((await host(new Request(origin+'/secure-admin/command-center-other?utm_source=x'),env)).status,404)});

test('real pinned owner pages render fixed push presentation classes without breaking inline scripts',async()=>{
 const {releasePages}=await import('./production-static-page-content.mjs');const {Script}=await import('node:vm');
 const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:'owner'}),loadPage:async path=>new Response(releasePages[path],{headers:{'Content-Type':'text/html'}})});
 for(const path of ['/secure-admin/command-center','/secure-admin/driver']){const res=await host(new Request(origin+path),env);assert.equal(res.status,200);const html=await res.text();assert.match(html,/brc-push-available/);const script=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].find(m=>m[1].includes('b.pushStatus'));assert.ok(script);assert.doesNotThrow(()=>new Script(script[1]));}
});

test('actual pinned Command Center and Rider Hub receive only protected unified view hooks',async()=>{
 const {releasePages}=await import('./production-static-page-content.mjs');const {Script}=await import('node:vm');
 const loader=async path=>new Response(releasePages[path],{headers:{'Content-Type':'text/html'}});
 const driver=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:'owner'}),loadPage:loader});
 const cc=await(await driver(new Request(origin+'/secure-admin/command-center'),env)).text();
 assert.match(cc,/__brcUnifiedDispatchRelease = true/);assert.match(cc,/let rides=state.bookings;/);assert.match(cc,/\.list\('all'\)/);assert.match(cc,/data-brc-standard-status/);assert.match(cc,/__brcRefreshExcursions/);
 for(const m of cc.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(m[1].includes('function renderDispatch'))assert.doesNotThrow(()=>new Script(m[1]));
 const {createRiderPageRelease}=await import('./production-rider-page-release.mjs');
 const rider=createRiderPageRelease({origin,loadPage:loader});const html=await(await rider(new Request(origin+'/rider/myride.html'),{...env,EXCURSION_RIDER_PAGES_READY:'true'})).text();
 assert.match(html,/__brcHideClearedExcursions\?\.\(set\)/);assert.match(html,/clearHistory\(\[\]\)/);assert.match(html,/loadRides\(\);window\.__brcRefreshRiderExcursions/);
 for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(m[1].includes('function clearHistory'))assert.doesNotThrow(()=>new Script(m[1]));
});

test('venue panel is owner-only, default disabled, private configuration not embedded',async()=>{
 const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:'owner'}),loadPage:async()=>new Response('<html><head><script>const secure=window.__brcSecureDriverRelease===true;</script></head><body></body></html>',{headers:{'Content-Type':'text/html'}})});
 const req=new Request(origin+'/secure-admin/command-center'),on={...env,EXCURSION_VENUE_BILLING_ENABLED:'true',BRC_VENUE_INTAKE_ENABLED:'true',BRC_VENUE_INTAKE_CONFIG:'private-marker'};
 assert.doesNotMatch(await (await host(req,env)).text(),/mountVenueOwnerPanel/);
 const html=await (await host(req,on)).text();assert.match(html,/mountVenueOwnerPanel/);assert.doesNotMatch(html,/private-marker/);
 const {Script}=await import('node:vm');const js=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(x=>x[1].includes('mountVenueOwnerPanel'))[1];assert.doesNotThrow(()=>new Script(js));
});

test('manual ride shortcut is injected exactly once into protected dispatch header',async()=>{
 const {releasePages}=await import('./production-static-page-content.mjs');
 const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:'owner'}),loadPage:async path=>new Response(releasePages[path],{headers:{'Content-Type':'text/html'}})});
 const html=await(await host(new Request(origin+'/secure-admin/command-center'),env)).text();
 assert.equal(html.split('<div class="dispatch-head"><button class="btn small" type="button" data-open="manual">').length,2);
 assert.match(html,/id="manualDrawer"/);
});

test('protected manual ride forms mark the sponsored draft only when billing is enabled',async()=>{
 const {releasePages}=await import('./production-static-page-content.mjs');const {Script}=await import('node:vm');
 const owner='owner@example.test',gates={...env,EXCURSION_OWNER_EMAIL:owner,EXCURSION_GENERAL_REQUEST_ENABLED:'true',EXCURSION_OWNER_REVIEW_READY:'true',EXCURSION_OPERATIONAL_TIMING_ENABLED:'true',EXCURSION_MANUAL_OWNER_ENABLED:'true',EXCURSION_MANUAL_OWNER_READY:'true',EXCURSION_REVIEWED_VENUES:JSON.stringify([{id:'test',label:'Test',highDemandWindows:[]}]),EXCURSION_VENUE_BILLING_ENABLED:'true'};
 const host=createDriverPageRelease({origin,authenticate:async()=>({role:'owner',id:owner}),loadPage:async path=>new Response(releasePages[path],{headers:{'Content-Type':'text/html'}})});
 for(const path of ['/secure-admin/command-center','/secure-admin/driver']){
  const req=new Request(origin+path),html=await(await host(req,gates)).text();
  assert.match(html,/Venue-sponsored ride/);assert.match(html,/\.\.\.\(document\.getElementById\("brcManualRideType"\)/);
  const draft=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].find(m=>/function secureManual(?:Fallback)?Draft/.test(m[1]));assert.ok(draft);assert.doesNotThrow(()=>new Script(draft[1]));
  assert.doesNotMatch(await(await host(req,{...gates,EXCURSION_VENUE_BILLING_ENABLED:'false'})).text(),/option\.textContent="Venue-sponsored ride"/);
 }
});
