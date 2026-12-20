import test from 'node:test';import assert from 'node:assert/strict';import {createLiveRefundAdapter,createOwnerRefundHost} from './production-refunds.mjs';
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_LIVE_REFUNDS_ENABLED:'true',SQUARE_LIVE_ACCESS_TOKEN:'test',SQUARE_LIVE_LOCATION_ID:'location',SQUARE_LIVE_API_VERSION:'test'},origin='https://example.test';
test('live refund adapter is gated and independently reads the original payment amount and location',async()=>{
 let calls=0;assert.throws(()=>createLiveRefundAdapter({env:{...env,EXCURSION_LIVE_REFUNDS_ENABLED:'false'},fetcher:()=>assert.fail()}));
 const square=createLiveRefundAdapter({env,fetcher:async(u,o)=>{
  calls++;assert.match(u,/^https:\/\/connect\.squareup\.com\/v2\/refunds/);
  if(o.method==='POST'){const b=JSON.parse(o.body);assert.equal(b.payment_id,'payment');assert.deepEqual(b.amount_money,{amount:6000,currency:'USD'});return Response.json({refund:{id:'refund'}})}
  return Response.json({refund:{id:'refund',payment_id:'payment',location_id:'location',amount_money:{amount:6000,currency:'USD'},status:'COMPLETED'}});
 }});
 await assert.rejects(square.refundReservation({paymentId:'payment',amountCents:1,idempotencyKey:'key',authorized:true}));assert.equal(calls,0);
 assert.deepEqual(await square.refundReservation({paymentId:'payment',amountCents:6000,idempotencyKey:'key',authorized:true}),{reference:'refund',paymentId:'payment',amountCents:6000,status:'COMPLETED',verified:true});assert.equal(calls,2);
});
test('owner refund run rejects untrusted body and actor before dispatch',async()=>{
 let count=0;const host=createOwnerRefundHost({origin,authenticate:async()=>({role:'owner',id:'owner'}),dispatch:async()=>{count++;return {completed:1,pending:0,review:0}}});
 const req=(body)=>new Request(origin+'/secure-admin/excursions/refunds',{method:'POST',headers:{Origin:origin},...(body?{body}:{})});
 assert.equal((await host(req(),{...env,EXCURSION_LIVE_REFUNDS_ENABLED:'false'})).status,404);assert.equal((await host(req('{}'),env)).status,403);assert.equal((await host(req(),env)).status,200);assert.equal(count,1);
});
