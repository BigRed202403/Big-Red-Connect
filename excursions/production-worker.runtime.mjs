import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {fileURLToPath} from 'node:url';import {Miniflare} from 'miniflare';
const meta=JSON.parse(await readFile(new URL('./production-worker-upload.json',import.meta.url),'utf8')),origin='https://isolated-production.example';
function fixture(t,patch={}){
 const bindings={...Object.fromEntries(meta.bindings.filter(b=>b.type==='plain_text').map(b=>[b.name,b.text])),EXCURSION_RIDER_ORIGIN:origin,EXCURSION_IDENTITY_ADMIN_ORIGIN:origin,...patch};
 const durableObjects=Object.fromEntries(meta.bindings.filter(b=>b.type==='durable_object_namespace').map(b=>[b.name,{className:b.class_name,useSQLite:true}]));
 const mf=new Miniflare({modules:true,scriptPath:fileURLToPath(new URL('./'+meta.main_module,import.meta.url)),compatibilityDate:meta.compatibility_date,bindings,durableObjects});t.after(()=>mf.dispose());return mf;
}
test('production runtime template defaults deny, binds only new private SQLite classes, and has zero route budget',async t=>{
 const mf=fixture(t);
 const vars=Object.fromEntries(meta.bindings.filter(b=>b.type==='plain_text').map(b=>[b.name,b.text]));
 assert.equal(vars.EXCURSION_ROUTE_DAILY_CAP,'0');assert.equal(vars.EXCURSION_ROUTE_RIDER_DAILY_CAP,'0');
 assert.equal(meta.bindings.some(b=>b.script_name||b.namespace_id||b.type==='secret_text'),false);
 for(const path of ['/secure-rider/login','/secure-rider/profile','/secure-rider/bookings','/secure-rider/excursions','/secure-admin/standard-bookings','/secure-admin/excursions/board','/webhooks/quo/inbound-verification','/finance','/owned-rider-payment'])assert.equal((await mf.dispatchFetch(origin+path)).status,404);
 const lock=(await mf.getDurableObjectNamespace('RESERVATION_LOCK')).getByName('BIG_RED');
 assert.equal((await lock.fetch('https://private.invalid/finance')).status,404);
 await assert.rejects(async()=>lock.readOwnedStandard('rider-a','id'));
});
test('production runtime never releases rider page if prerequisites missing',async t=>{
 const mf=fixture(t,{EXCURSION_RIDER_PAGES_READY:'true'});
 const res=await mf.dispatchFetch(origin+'/rider/rider.html');assert.equal(res.status,503);assert.doesNotMatch(await res.text(),/__brcSecurePageRelease/);
});
