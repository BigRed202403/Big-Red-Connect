import test from 'node:test';
import assert from 'node:assert/strict';
import {createSquareSandbox} from './square-sandbox.mjs';
const config={accessToken:'fake-sandbox-token',locationId:'loc',apiVersion:'2026-01-22'};
const payment={id:'p',status:'COMPLETED',location_id:'loc',customer_id:'c',reference_id:'b',amount_money:{amount:6000,currency:'USD'}};
const expected={customerId:'c',amountCents:6000,bookingReference:'b'};
function adapter(result){return createSquareSandbox({...config,fetcher:async(url,options)=>{assert.ok(url.startsWith('https://connect.squareupsandbox.com/v2/'));assert.equal(options.headers.Authorization,'Bearer fake-sandbox-token');return Response.json(result)}})}
test('Square verifier accepts completed matching reservation only',async()=>{
 assert.deepEqual(await adapter({payment}).readPayment('p',expected),{reference:'p',amountCents:6000,verified:true,method:'square'});
 for(const patch of [{status:'PENDING'},{status:'FAILED'},{location_id:'other'},{customer_id:'other'},{reference_id:'other'},{id:'other'},{amount_money:{amount:5999,currency:'USD'}},{amount_money:{amount:6000,currency:'CAD'}},{refunded_money:{amount:1,currency:'USD'}}]){
  await assert.rejects(adapter({payment:{...payment,...patch}}).readPayment('p',expected));
 }
});
test('Square verifies enabled card ownership and returns safe fields',async()=>{
 const card={id:'card',customer_id:'c',enabled:true,last_4:'1111',card_brand:'VISA',secret:'not returned'};
 assert.deepEqual(await adapter({card}).readCard('card','c'),{id:'card',customerId:'c',last4:'1111',brand:'VISA'});
 for(const patch of [{enabled:false},{customer_id:'other'},{id:'other'}])await assert.rejects(adapter({card:{...card,...patch}}).readCard('card','c'));
});
test('Square errors fail closed without exposing provider error details',async()=>{
 const client=createSquareSandbox({...config,fetcher:async()=>new Response('private detail',{status:503})});
 await assert.rejects(client.readPayment('p',expected),/reconcile before retry/);
 assert.throws(()=>createSquareSandbox({}));
});
