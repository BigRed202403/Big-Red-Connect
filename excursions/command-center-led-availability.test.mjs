import test from 'node:test';
import assert from 'node:assert/strict';
import {Script,createContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {releasePages} from './production-static-page-content.mjs';
import {enhanceSonaCommandCenter,shouldAnnounceSonaOnline} from './command-center-availability.mjs';
import {createDriverPageRelease} from './production-driver-page-release.mjs';

const source=releasePages['/command-center.html'];
const enhanced=enhanceSonaCommandCenter(source);
function refreshHarness({hidden=false,selection='online',status='online',get=async()=>({status:'away'}),pending=false,revision=0}={}){
 const start=enhanced.indexOf('async function refreshSharedAvailability(){');
 const end=enhanced.indexOf('async function loadSonaAvailability(){',start);
 assert.ok(start>=0&&end>start);
 const calls=[],select={value:selection},state={status};
 const context=createContext({document:{hidden},API:{status:'/status-api'},state,$:()=>select,
 jsonFetch:async(...args)=>{calls.push(['fetch',...args]);return get(...args)},
 renderStatus:()=>{calls.push(['render']);select.value=state.status},manageGps:()=>calls.push(['gps']),
 updateSonaModeControl:()=>calls.push(['controls']),loadSonaAvailability:async()=>calls.push(['sona']),
 sonaSavePending:pending,sonaStatusRefreshPending:false,sonaStatusWriteRevision:revision});
 new Script(enhanced.slice(start,end)).runInContext(context);
 return {context,calls,select,state,refresh:()=>new Script('refreshSharedAvailability()').runInContext(context)};
}
test('shared refresh renders pinned owner page with and without reservation controls',()=>{
 for(const reservations of [false,true]){
  const html=enhanceSonaCommandCenter(source,{reservations});
  assert.match(html,/refreshSharedAvailability/);
  assert.match(html,/15000/);
  assert.equal(html.includes('id="sonaReservationPanel"'),reservations);
  for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))if(m[1].includes('refreshSharedAvailability'))assert.doesNotThrow(()=>new Script(m[1]));
 }
 assert.throws(()=>enhanceSonaCommandCenter('<html></html>'),/anchor mismatch/);
});
test('shared refresh is read-only and updates clean selection without losing a dirty selection',async()=>{
 for(const selection of ['online','offline']){
  const h=refreshHarness({selection});
  await h.refresh();
  assert.equal(h.state.status,'away');
  assert.equal(h.select.value,selection==='online'?'away':'offline');
  assert.match(h.calls[0][1],/^\/status-api\/status\?t=/);
  assert.equal(h.calls[0][2].method,undefined);
  assert.equal(h.calls.filter(c=>c[0]==='sona').length,1);
 }
});
test('shared refresh suppresses hidden, pending, overlapping, stale and invalid results',async()=>{
 for(const opt of [{hidden:true},{pending:true}]){
  const h=refreshHarness(opt);await h.refresh();assert.equal(h.calls.length,0);
 }
 let finish;
 const h=refreshHarness({get:()=>new Promise(r=>finish=r)});
 const first=h.refresh();await h.refresh();assert.equal(h.calls.length,1);
 h.context.sonaStatusWriteRevision++;finish({status:'away'});await first;
 assert.equal(h.state.status,'online');assert.equal(h.context.sonaStatusRefreshPending,false);
 const bad=refreshHarness({get:async()=>({status:'unknown'})});await bad.refresh();assert.equal(bad.state.status,'online');
 const fail=refreshHarness({get:async()=>{throw Error('offline')}});await fail.refresh();assert.equal(fail.state.status,'online');assert.equal(fail.context.sonaStatusRefreshPending,false);
});
test('online announcement requires verified routing and unexpired intake',()=>{
 const receipt={sonaSync:'updated',sonaIntake:{routing:'on-duty',effectiveStatus:'online',expiresAt:1001}};
 assert.equal(shouldAnnounceSonaOnline(receipt,1000),true);
 assert.equal(shouldAnnounceSonaOnline(receipt,1001),false);
 assert.equal(shouldAnnounceSonaOnline({...receipt,sonaSync:'dry-run'},1000),false);
});
test('LED controller assets retain Quick Controls, center-out picture and five-speed encoder',()=>{
 const html=readFileSync(new URL('../led-controller/index.html',import.meta.url),'utf8');
 assert.match(html,/Quick Controls/);
 assert.match(html,/Very Slow/);assert.match(html,/Very Fast/);
 assert.match(html,/2200,1600,1200,900,650/);
 assert.match(html,/\[0\.25,0\.5,0\.75\]/);
 const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
 assert.doesNotThrow(()=>new Script(script));
 const encoder=script.slice(script.indexOf('function packet('),script.indexOf('let prepared='));
 assert.equal(new Script(encoder+';selfTest()').runInNewContext(),true);
});
test('combined release keeps LED feature owner-only, default off, and separate from driver fallback',async()=>{
 const origin='https://example.test';
 const keys='ADMIN_ENABLED SHARED_DISPATCH_READY STANDARD_BOOKINGS_READY LEGACY_BOOKINGS_FENCED STANDARD_DRIVER_READY STANDARD_MANUAL_READY STANDARD_FALLBACK_READY STANDARD_SETTLEMENT_ENABLED STANDARD_SETTLEMENT_READY STANDARD_HOSTED_PAYMENT_ENABLED LIVE_PAYMENT_ENABLED LIVE_PAYMENTS_READY TRANSACTIONAL_PROFILE_READY LEGACY_PROFILE_FENCED PRODUCTION_RIDER_AUTH_ENABLED REVIEWED_IDENTITY_READY QUO_INBOUND_ENABLED'.split(' ');
 const env={EXCURSION_ENVIRONMENT:'production',...Object.fromEntries(keys.map(k=>['EXCURSION_'+k,'true'])),PRIVATE_ROUTING:{sonaUiFlags:async()=>({enabled:true,reservations:true})}};
 const host=actor=>createDriverPageRelease({origin,authenticate:async()=>actor,loadPage:async path=>new Response(releasePages[path],{headers:{'Content-Type':'text/html'}})});
 const owner=host({role:'owner',id:'owner'});
 const req=new Request(origin+'/secure-admin/command-center');
 const off=await(await owner(req,env)).text();assert.doesNotMatch(off,/brc-led-owner-script/);assert.match(off,/refreshSharedAvailability/);
 const on=await(await owner(req,{...env,BRC_LED_PANEL_ENABLED:'true'})).text();assert.match(on,/brc-led-owner-script/);assert.match(on,/refreshSharedAvailability/);assert.match(on,/__brcUnifiedDispatchRelease/);
 const fallback=await(await owner(new Request(origin+'/secure-admin/driver'),{...env,BRC_LED_PANEL_ENABLED:'true'})).text();assert.doesNotMatch(fallback,/brc-led-owner-script/);
 assert.equal((await host(null)(req,{...env,BRC_LED_PANEL_ENABLED:'true'})).status,404);
});
