import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createDriverPageRelease,productionDriverPageReady} from './production-driver-page-release.mjs';
import {releasePages} from './production-static-page-content.mjs';
import {createPrivateDispatchReadHost} from './private-dispatch-read.mjs';
import {createSecureDriverBookingClient} from './secure-driver-booking-client.mjs';

const origin='https://bigredconnectokc.com';
const flags=new Proxy({EXCURSION_ENVIRONMENT:'production'},{get:(obj,key)=>obj[key]??'true'});
const owner=async()=>({role:'owner',id:'test-owner'});
const pageLoader=async(path)=>new Response(releasePages[path],{headers:{'Content-Type':'text/html'}});
const legacyBase='https://bigred-bookings.bigredtransportation.workers.dev';

for(const path of ['/secure-admin/driver','/secure-admin/command-center']){
 test(path+' releases the secure branch before dispatch scripts',async()=>{
  assert.equal(productionDriverPageReady(flags),true);
  const res=await createDriverPageRelease({origin,loadPage:pageLoader,authenticate:owner})(new Request(origin+path),flags);
  assert.equal(res.status,200);
  assert.match(res.headers.get('Cache-Control'),/no-store/);
  const html=await res.text();
  const marker='<script>window.__brcSecureDriverRelease = true;</script>';
  assert.ok(html.includes(marker));
  assert.ok(html.indexOf(marker)<html.indexOf('const secureDriverRelease=window.__brcSecureDriverRelease===true;'));
  const context=vm.createContext({window:{}});
  vm.runInContext('window.__brcSecureDriverRelease = true;',context);
  assert.equal(vm.runInContext('window.__brcSecureDriverRelease===true',context),true);
  assert.match(html,/secure-driver-booking-client\.mjs/);
 });
}
test('driver page rejects a non-owner and legacy query variants',async()=>{
 const page=createDriverPageRelease({origin,loadPage:pageLoader,authenticate:async()=>({role:'rider',id:'test-rider'})});
 assert.equal((await page(new Request(origin+'/secure-admin/driver'),flags)).status,404);
 const trusted=createDriverPageRelease({origin,loadPage:pageLoader,authenticate:owner});
 assert.equal((await trusted(new Request(origin+'/secure-admin/driver?t=1'),flags)).status,404);
});
test('private automation conflict read cannot serve legacy browser polls with timestamp',async()=>{
 const host=createPrivateDispatchReadHost({list:async()=>[],read:async()=>null,excursions:async()=>({bookings:[{id:'test-excursion'}]}),isReady:()=>true});
 const withTimestamp=await host(new Request(legacyBase+'/api/driver/bookings?scope=active&t=1'),{});
 assert.equal(withTimestamp.status,400);
 const withoutTimestamp=await host(new Request(legacyBase+'/api/driver/bookings?scope=active'),{});
 assert.equal(withoutTimestamp.status,409);
 assert.match((await withoutTimestamp.json()).error,/Excursion present/);
});
test('secure browser reads only canonical endpoint for active and all scopes',async()=>{
 const calls=[];
 const client=createSecureDriverBookingClient({fetcher:async(url,options)=>{calls.push({url,options});return Response.json({bookings:[{revision:1,booking:{id:'active',status:'REQUESTED'}},{revision:2,booking:{id:'completed',status:'COMPLETED'}}]})}});
 assert.deepEqual((await client.list('active')).map(b=>b.id),['active']);
 assert.deepEqual((await client.list('all')).map(b=>b.id),['active','completed']);
 assert.deepEqual(calls.map(c=>c.url),['/secure-admin/standard-bookings','/secure-admin/standard-bookings']);
 assert.ok(calls.every(c=>c.options.cache==='no-store'&&c.options.credentials==='same-origin'));
});
test('secure client fails closed rather than retrying a legacy endpoint',async()=>{
 const calls=[];
 const client=createSecureDriverBookingClient({fetcher:async(url)=>{calls.push(url);return new Response(null,{status:503})}});
 await assert.rejects(client.list('active'),/Secure dispatch unavailable: 503/);
 assert.deepEqual(calls,['/secure-admin/standard-bookings']);
});
