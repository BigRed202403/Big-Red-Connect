import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
const ORIGIN='https://bigredconnectokc.com';
function fixture(){
 const handlers={},add=[],puts=[],matches=[],requests=[],deleted=[];
 const cache={addAll:async paths=>{add.push(...paths)},match:async req=>{matches.push(typeof req==='string'?req:req.url);return null},put:async (req,res)=>{puts.push(req.url)}};
 const self={location:{origin:ORIGIN},addEventListener:(name,fn)=>handlers[name]=fn,skipWaiting(){},clients:{claim(){}}};
 const caches={open:async()=>cache,match:cache.match,keys:async()=>['bigredconnect-v7','bigredconnect-v8','unrelated'],delete:async k=>{deleted.push(k);return true}};
 const response=(headers={})=>({status:200,type:'basic',headers:new Headers(headers),clone(){return this}});
 let offline=false;
 const fetch=async(req,options)=>{requests.push({url:req.url,options});if(offline)throw Error('offline');return response(req.url.includes('private')?{'Cache-Control':'private, no-store'}:{})};
 vm.runInNewContext(source,{self,caches,URL,Response,fetch});
 const lifecycle=async name=>{let p;handlers[name]({waitUntil:x=>p=x});await p};
 const dispatch=async(path,{accept='application/json',cacheMode='default',method='GET'}={})=>{
  const req={method,url:path.startsWith('https:')?path:ORIGIN+path,cache:cacheMode,headers:new Headers({accept}),destination:''};let p;
  handlers.fetch({request:req,respondWith:x=>p=x});return p===undefined?{handled:false}:{handled:true,response:await p};
 };
 return {add,puts,requests,matches,deleted,lifecycle,dispatch,setOffline:()=>offline=true};
}

test('install precaches public shell assets only; old service-worker caches are removed but unrelated caches survive',async()=>{
 const f=fixture();await f.lifecycle('install');await f.lifecycle('activate');
 assert.ok(f.add.includes('/index.html'));assert.ok(f.add.some(p=>p.startsWith('/Official%20Logo.png')));
 assert.ok(!f.add.some(p=>/^\/(?:rider(?:\/|-login)|control(?:\.html)?|admin(?:\.html)?|secure-)/.test(p)));
 assert.ok(f.deleted.includes('bigredconnect-v8'));assert.ok(!f.deleted.includes('unrelated'));
});
test('rider aliases, owner controls, secure pages, API routes and deliberate live reads bypass offline cache',async()=>{
 const f=fixture();const targets=['/rider-login.html','/rider-login','/rider/myride.html?id=fixture','/rider/myride?id=fixture','/rider/rider.html','/rider/profile','/rider/ride-request','/control.html','/control','/admin.html','/admin','/beta-control','/beta-admin-driver.html','/command-center','/command-center.html','/admin-driver','/secure-admin/command-center','/secure-rider/profile','/excursions/a.mjs','/api/hero-weather','/api/status'];
 for(const p of targets)assert.equal((await f.dispatch(p,{accept:'text/html'})).handled,false,p);
 assert.equal((await f.dispatch('/live.json',{cacheMode:'no-store'})).handled,false);
 assert.equal((await f.dispatch('/public.txt',{method:'POST'})).handled,false);
 assert.equal((await f.dispatch('https://example.invalid/status')).handled,false);
 assert.equal(f.requests.length,0);assert.equal(f.matches.length,0);assert.equal(f.puts.length,0);
});
test('public offline shell/static assets still work, private response is never stored',async()=>{
 const f=fixture();assert.equal((await f.dispatch('/style.css',{accept:'text/css'})).handled,true);assert.ok(f.puts.some(p=>p.endsWith('/style.css')));
 await f.dispatch('/private.json');assert.ok(!f.puts.some(p=>p.endsWith('/private.json')));
 assert.equal((await f.dispatch('/live.html',{accept:'text/html'})).handled,true);assert.equal(f.requests.at(-1).options.cache,'no-store');
 f.setOffline();assert.equal((await f.dispatch('/rider/myride?id=fixture',{accept:'text/html'})).handled,false);
});
