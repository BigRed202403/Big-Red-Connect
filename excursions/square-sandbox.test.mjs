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

test('saved card charge sends stable idempotency key on retry and verifies result',async()=>{
 const calls=[];
 const client=createSquareSandbox({...config,fetcher:async(url,options)=>{
  if(url.endsWith('/cards/card'))return Response.json({card:{id:'card',customer_id:'c',enabled:true}});
  if(options.method==='POST'){calls.push(JSON.parse(options.body));return Response.json({payment:{id:'p'}})}
  return Response.json({payment});
 }});
 const intent={idempotencyKey:'stable-booking-reservation-1',cardId:'card',customerId:'c',bookingReference:'b',amountCents:6000,authorized:true,purpose:'reservation'};
 assert.equal((await client.chargeSavedCard(intent)).verified,true);
 await client.chargeSavedCard(intent);
 assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].idempotency_key,intent.idempotencyKey);
});
test('saved card charge rejects invalid authorization before network activity',async()=>{
 const client=createSquareSandbox({...config,fetcher:async()=>{throw Error('unexpected network call')}});
 const intent={idempotencyKey:'stable-key',cardId:'card',customerId:'c',bookingReference:'b',amountCents:6000,authorized:true,purpose:'reservation'};
 for(const patch of [{authorized:false},{amountCents:5999},{idempotencyKey:''},{purpose:'other'}])await assert.rejects(client.chargeSavedCard({...intent,...patch}),/Invalid authorized charge intent/);
});

test('card creation uses sandbox token and verifies returned card ownership',async()=>{
 const calls=[];
 const client=createSquareSandbox({...config,fetcher:async(url,options)=>{
  calls.push({url,method:options.method,body:options.body?JSON.parse(options.body):null});
  return Response.json({card:{id:'card',customer_id:'c',enabled:true,last_4:'1111',card_brand:'VISA'}});
 }});
 const result=await client.createCard({sourceToken:'fake-sdk-token',customerId:'c',idempotencyKey:'card-create-a',authorized:true});
 assert.deepEqual(result,{id:'card',customerId:'c',last4:'1111',brand:'VISA'});
 assert.equal(calls.length,2);
 assert.deepEqual(calls[0].body,{source_id:'fake-sdk-token',idempotency_key:'card-create-a',card:{customer_id:'c'}});
 assert.equal(calls[1].method,'GET');
});
test('card creation rejects absent consent and mismatched provider ownership',async()=>{
 let calls=0;
 const client=createSquareSandbox({...config,fetcher:async()=>{calls++;return Response.json({card:{id:'card',customer_id:'other',enabled:true}})}});
 const input={sourceToken:'fake-sdk-token',customerId:'c',idempotencyKey:'card-create-a',authorized:true};
 await assert.rejects(client.createCard({...input,authorized:false}),/not authorized/);
 assert.equal(calls,0);
 await assert.rejects(client.createCard(input),/Card not verified/);
 assert.equal(calls,2);
});

const refund={id:'refund-1',payment_id:'p',location_id:'loc',amount_money:{amount:6000,currency:'USD'},status:'COMPLETED'};
const refundInput={paymentId:'p',amountCents:6000,idempotencyKey:'refund-stable',authorized:true};
test('linked refund submits original payment and stable key and independently verifies completion',async()=>{
 const calls=[];
 const client=createSquareSandbox({...config,fetcher:async(url,o)=>{calls.push({url,method:o.method,body:o.body?JSON.parse(o.body):null});return Response.json({refund})}});
 const result=await client.refundReservation(refundInput);
 assert.deepEqual(result,{reference:'refund-1',paymentId:'p',amountCents:6000,status:'COMPLETED',verified:true});
 assert.equal(calls.length,2);assert.equal(calls[0].body.payment_id,'p');assert.equal(calls[0].body.idempotency_key,'refund-stable');assert.equal(calls[1].method,'GET');
});
test('pending, failed or rejected refunds are never reported as completed',async()=>{
 for(const status of ['PENDING','FAILED','REJECTED']){
  const result=await adapter({refund:{...refund,status}}).readRefund('refund-1',refundInput);
  assert.equal(result.verified,false);assert.equal(result.status,status);
 }
});
test('refund verification rejects wrong original payment, amount, currency, location or identity',async()=>{
 for(const patch of [{payment_id:'other'},{amount_money:{amount:5999,currency:'USD'}},{amount_money:{amount:6000,currency:'CAD'}},{location_id:'other'},{id:'other'}])await assert.rejects(adapter({refund:{...refund,...patch}}).readRefund('refund-1',refundInput),/Refund not verified/);
});
test('unauthorized or incorrect reservation refunds are rejected before provider calls',async()=>{
 const client=createSquareSandbox({...config,fetcher:async()=>{throw Error('unexpected network call')}});
 for(const patch of [{authorized:false},{amountCents:1},{idempotencyKey:''},{paymentId:''}])await assert.rejects(client.refundReservation({...refundInput,...patch}),/Invalid authorized reservation refund/);
});
