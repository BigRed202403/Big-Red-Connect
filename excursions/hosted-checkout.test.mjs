import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createSquareHostedCheckout,createLiveSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {HostedCheckoutIntents,createHostedCheckoutWorkflow} from './hosted-checkout-intents.mjs';
const config={accessToken:'fake-sandbox-token',locationId:'loc',apiVersion:'2026-01-22'};
const intent={bookingId:'booking',bookingReference:'brc-ref',idempotencyKey:'stable-link-key',purpose:'reservation',amountCents:6000,authorized:true};
const link={id:'link',order_id:'order',url:'https://sandbox.square.link/u/test123'};
const checkout={linkId:'link',orderId:'order',locationId:'loc',url:link.url};
const money={amount:6000,currency:'USD'};
const order={id:'order',location_id:'loc',reference_id:'brc-ref',total_money:money,state:'OPEN'};
const payment={id:'payment',order_id:'order',location_id:'loc',status:'COMPLETED',amount_money:money,total_money:money};
function fixture(overrides={}){
 const calls=[];
 const client=createSquareHostedCheckout({...config,fetcher:async(u,o)=>{
  assert.equal(new URL(u).origin,'https://connect.squareupsandbox.com');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer fake-sandbox-token');
  calls.push({u,method:o.method,body:o.body?JSON.parse(o.body):null});
  if(o.method==='POST')return Response.json({payment_link:overrides.link||link});
  if(u.includes('/payments/'))return Response.json({payment:overrides.payment||payment});
  if(u.includes('/orders/'))return Response.json({order:overrides.order||order});
  throw Error('unexpected');
 }});
 return {client,calls};
}
function journal(t,options){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 return new HostedCheckoutIntents(storage,options);
}
test('Square-hosted $60 checkout uses exclusive sandbox URL and independently verifies order',async()=>{
 const {client,calls}=fixture();
 assert.deepEqual(await client.createReservationLink(intent),checkout);
 assert.equal(calls.length,2);assert.equal(calls[0].body.idempotency_key,intent.idempotencyKey);
 assert.equal(calls[0].body.order.reference_id,intent.bookingReference);
 assert.deepEqual(calls[0].body.order.line_items[0].base_price_money,money);
 assert.equal(calls[0].body.checkout_options.allow_tipping,false);
 assert.equal(Object.hasOwn(calls[0].body.order,'customer_id'),false);
});
test('invalid amount, authority or purpose reject before provider call',async()=>{
 const {client,calls}=fixture();
 for(const patch of [{authorized:false},{amountCents:5999},{purpose:'balance'},{idempotencyKey:''}])await assert.rejects(client.createReservationLink({...intent,...patch}));
 assert.equal(calls.length,0);
});
test('reject live, spoofed, credentialed and unsafe checkout URLs',async()=>{
 for(const url of ['https://square.link/u/test','https://sandbox.square.link.evil.test/u/test','https://evil.test/u/test','http://sandbox.square.link/u/test','https://user:pass@sandbox.square.link/u/test','https://sandbox.square.link/u/test?x=1'])
  await assert.rejects(fixture({link:{...link,url}}).client.createReservationLink(intent));
});
test('reject wrong order identity, amount, reference or location at creation',async()=>{
 for(const patch of [{id:'other'},{location_id:'other'},{reference_id:'other'},{total_money:{amount:5999,currency:'USD'}},{state:'CANCELED'}])await assert.rejects(fixture({order:{...order,...patch}}).client.createReservationLink(intent));
});
test('verified payment does not require buyer to be the booked rider; provider order identity is authoritative',async()=>{
 const {client}=fixture({payment:{...payment,customer_id:'different-payer'}});
 assert.deepEqual(await client.readReservationPayment('payment',intent,checkout),{reference:'payment',orderId:'order',linkId:'link',locationId:'loc',amountCents:6000,method:'square',verified:true});
});
test('wrong or incomplete payment and wrong order are rejected',async()=>{
 for(const patch of [{id:'other'},{order_id:'other'},{location_id:'other'},{status:'PENDING'},{amount_money:{amount:6000,currency:'CAD'}},{total_money:{amount:6100,currency:'USD'}},{tip_money:{amount:100,currency:'USD'}},{refunded_money:{amount:1,currency:'USD'}}])await assert.rejects(fixture({payment:{...payment,...patch}}).client.readReservationPayment('payment',intent,checkout));
 await assert.rejects(fixture({order:{...order,reference_id:'other'}}).client.readReservationPayment('payment',intent,checkout));
});
test('journal records immutable intent, unique order and payment and idempotent verification',async t=>{
 const l=journal(t),{client}=fixture(),flow=createHostedCheckoutWorkflow({ledger:l,square:client,beginEligible:async()=>intent});
 assert.deepEqual(await flow.create('booking'),checkout);
 assert.deepEqual(await flow.create('booking'),checkout);
 const result=await flow.verify('booking','payment');assert.equal(result.state,'verified');assert.equal(result.paymentReference,'payment');
 assert.equal((await flow.verify('booking','payment')).paymentReference,'payment');
 assert.throws(()=>l.prepare({...intent,idempotencyKey:'new-key'}));
 assert.throws(()=>l.prepare({...intent,bookingId:'other',idempotencyKey:'other-key'}));
 assert.throws(()=>l.prepare({...intent,bookingId:'other',bookingReference:'other-ref'}));
 l.prepare({...intent,bookingId:'other',bookingReference:'other-ref',idempotencyKey:'other-key'});l.markSubmitted('other');
 assert.throws(()=>l.markCreated('other',checkout));
 assert.throws(()=>l.markVerified('booking',{reference:'different',amountCents:6000,verified:true,method:'square',orderId:'order',linkId:'link',locationId:'loc'}));
});
test('ambiguous link creation cannot automatically resubmit or replace durable intent',async t=>{
 const l=journal(t);let calls=0;
 const flow=createHostedCheckoutWorkflow({ledger:l,beginEligible:async()=>intent,square:{async createReservationLink(){calls++;throw Error('timeout')}}});
 await assert.rejects(flow.create('booking'));assert.equal(l.get('booking').state,'submitted');await assert.rejects(flow.create('booking'),/reconcile/);assert.equal(calls,1);
});

test('live Square transport requires explicit production and dispatch gates; only production endpoint and links allowed',async()=>{
 let calls=0;const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_SHARED_DISPATCH_READY:'true',SQUARE_LIVE_ACCESS_TOKEN:'fake-live-token',SQUARE_LIVE_LOCATION_ID:'loc',SQUARE_LIVE_API_VERSION:'2026-01-22'};
 const fetcher=async(url,options)=>{calls++;assert.equal(new URL(url).origin,'https://connect.squareup.com');assert.equal(options.headers.Authorization,'Bearer fake-live-token');return options.method==='POST'?Response.json({payment_link:{...link,url:'https://square.link/u/test'}}):Response.json({order})};
 assert.throws(()=>createLiveSquareHostedCheckout({env:{...env,EXCURSION_ENVIRONMENT:'staging'},fetcher}));
 assert.throws(()=>createLiveSquareHostedCheckout({env:{...env,EXCURSION_LIVE_PAYMENT_ENABLED:'false'},fetcher}));
 assert.throws(()=>createLiveSquareHostedCheckout({env:{...env,EXCURSION_SHARED_DISPATCH_READY:'false'},fetcher}));
 assert.equal(calls,0);
 const live=createLiveSquareHostedCheckout({env,fetcher});assert.equal((await live.createReservationLink(intent)).url,'https://square.link/u/test');
 await assert.rejects(live.readReservationPayment('payment',intent,checkout));assert.equal(calls,2);
});
test('hosted checkout namespace cannot switch between sandbox and production',t=>{
 const sandbox=journal(t);assert.throws(()=>new HostedCheckoutIntents(sandbox.storage,{environment:'production'}));
 const live=journal(t,{environment:'production'});live.prepare(intent);live.markSubmitted('booking');
 assert.throws(()=>live.markCreated('booking',checkout));
 assert.equal(live.markCreated('booking',{...checkout,url:'https://square.link/u/test'}).state,'created');
 assert.throws(()=>new HostedCheckoutIntents(live.storage));
});
