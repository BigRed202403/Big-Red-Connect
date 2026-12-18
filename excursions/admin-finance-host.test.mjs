import test from 'node:test';
import assert from 'node:assert/strict';
import {createFinanceLoader,createFinanceModeController} from './admin-finance-host.mjs';
test('disabled finance host never mounts or loads in either mode',()=>{
 const c={},host=createFinanceModeController(c,{mount(){throw Error('must not mount')}});
 host.setMode('admin');assert.equal(c.hidden,true);host.setMode('driver');assert.equal(c.hidden,true);
});
test('enabled host mounts once and disposes on leaving Admin Mode',()=>{
 const c={};let mounted=0,disposed=0;
 const host=createFinanceModeController(c,{enabled:true,mount(){mounted++;return {dispose(){disposed++}}}});
 host.setMode('admin');host.setMode('admin');assert.equal(mounted,1);assert.equal(c.hidden,false);
 host.setMode('driver');assert.equal(disposed,1);assert.equal(c.hidden,true);
 host.setMode('admin');assert.equal(mounted,2);host.dispose();assert.equal(disposed,2);
});
test('loader uses same-origin protected route and never follows redirects or caches',async()=>{
 const load=createFinanceLoader(async(url,opts)=>{
  assert.equal(url,'/secure-admin/finance?after=a%26b&limit=25');
  assert.equal(opts.credentials,'same-origin');assert.equal(opts.cache,'no-store');assert.equal(opts.redirect,'error');
  return Response.json({items:[]});
 });
 assert.deepEqual(await load({after:'a&b'}),{items:[]});
});
test('loader rejects unauthorized and non-JSON responses',async()=>{
 for(const response of [new Response('forbidden',{status:403}),new Response('<html>login</html>',{headers:{'content-type':'text/html'}})]){
  await assert.rejects(createFinanceLoader(async()=>response)(),/Financial access unavailable/);
 }
});
