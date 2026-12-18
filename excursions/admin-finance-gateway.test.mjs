import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdminFinanceGateway} from './admin-finance-gateway.mjs';
const request=(query='',method='GET')=>new Request('https://example.test/internal/admin/finance'+query,{method});
function setup(actor,{failure=false}={}){
 const calls=[];
 const env={RESERVATION_LOCK:{getByName(name){assert.equal(name,'BIG_RED');return {async fetch(req){calls.push(req);return failure?new Response('private error',{status:500}):Response.json({items:[],pageTotals:{reviewCount:0},nextCursor:null})}}}}};
 return {calls,run:(req)=>createAdminFinanceGateway({authenticate:async()=>actor})(req,env)};
}
test('finance gateway rejects anonymous, rider and driver without querying ledger',async()=>{
 for(const [actor,status] of [[null,401],[{id:'r',role:'rider'},403],[{id:'d',role:'driver'},403]]){
  const s=setup(actor);assert.equal((await s.run(request())).status,status);assert.equal(s.calls.length,0);
 }
});
test('authenticated admin reads only private shared coordinator with bounded pagination',async()=>{
 const s=setup({id:'a',role:'admin'});
 const res=await s.run(request('?after=ride-12&limit=10'));
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
 assert.equal(s.calls.length,1);assert.equal(s.calls[0].method,'GET');
 assert.equal(new URL(s.calls[0].url).pathname,'/finance');
 assert.equal(new URL(s.calls[0].url).searchParams.get('after'),'ride-12');
 assert.equal(new URL(s.calls[0].url).searchParams.get('limit'),'10');
 assert.deepEqual(await res.json(),{items:[],pageTotals:{reviewCount:0},nextCursor:null});
});
test('finance gateway rejects writes, invalid cursors, oversized pages and role spoofing',async()=>{
 const s=setup({id:'a',role:'admin'});
 for(const q of ['?limit=0','?limit=101','?limit=1.5','?limit=1&limit=2','?role=admin','?after='+ 'a'.repeat(201)])assert.equal((await s.run(request(q))).status,400);
 assert.equal((await s.run(request('','POST'))).status,405);assert.equal(s.calls.length,0);
});
test('finance gateway fails closed without leaking private errors',async()=>{
 const s=setup({id:'a',role:'admin'},{failure:true});const res=await s.run(request());
 assert.equal(res.status,503);assert.deepEqual(await res.json(),{error:'service unavailable'});
});
