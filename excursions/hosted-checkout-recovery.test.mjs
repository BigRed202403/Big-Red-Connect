import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {HostedCheckoutIntents,createHostedCheckoutWorkflow,createHostedCheckoutRecovery} from './hosted-checkout-intents.mjs';
const intent={bookingId:'booking',bookingReference:'brc-ref',idempotencyKey:'stable-link-key',purpose:'reservation',amountCents:6000,authorized:true};
const link={id:'link',order_id:'order',url:'https://sandbox.square.link/u/test'};
const checkout={linkId:'link',orderId:'order',locationId:'loc',url:link.url};
const money={amount:6000,currency:'USD'};
const order={id:'order',location_id:'loc',reference_id:'brc-ref',total_money:money,state:'OPEN'};
const payment={id:'pay',order_id:'order',location_id:'loc',status:'COMPLETED',amount_money:money,total_money:money};
const verified={reference:'pay',orderId:'order',linkId:'link',locationId:'loc',amountCents:6000,method:'square',verified:true};
const paidOrder={...order,tenders:[{payment_id:'pay',amount_money:money}]};
function provider(handler){
 const calls=[];
 const client=createSquareHostedCheckout({accessToken:'test',locationId:'loc',apiVersion:'2026-01-22',fetcher:async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://connect.squareupsandbox.com');calls.push({path:u.pathname,method:opts.method});
  return Response.json(await handler(u,opts.method));
 }});
 return {client,calls};
}
function journal(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const ledger=new HostedCheckoutIntents(storage);ledger.prepare(intent);ledger.markSubmitted('booking');return ledger;
}
test('lost creation response is recovered from unique provider order across pages without POST',async t=>{
 const l=journal(t);
 const {client,calls}=provider(u=>{
  if(u.pathname.endsWith('/payment-links'))return u.searchParams.has('cursor')?{payment_links:[link]}:{payment_links:[{id:'other',order_id:'other-order'}],cursor:'page2'};
  if(u.pathname.endsWith('/other-order'))return {order:{id:'other-order',reference_id:'unrelated'}};
  return {order};
 });
 const flow=createHostedCheckoutWorkflow({ledger:l,square:client,beginEligible:async()=>intent});
 assert.deepEqual(await flow.recover('booking'),checkout);assert.equal(l.get('booking').state,'created');assert.equal(calls.every(x=>x.method==='GET'),true);
 assert.deepEqual(l.markCreated('booking',checkout).checkout,checkout);
});
test('no match, duplicate matches or truncated recovery remain unresolved',async t=>{
 const l=journal(t);
 for(const list of [[],[link,{...link,id:'other'}],Array.from({length:26},(_,i)=>({...link,id:'l'+i}))]){
  const {client}=provider(u=>u.pathname.endsWith('/payment-links')?{payment_links:list}:{order});
  const flow=createHostedCheckoutWorkflow({ledger:l,square:client,beginEligible:async()=>intent});
  await assert.rejects(flow.recover('booking'));assert.equal(l.get('booking').state,'submitted');
 }
});
test('provider order discovers and independently verifies completed tender',async()=>{
 const {client,calls}=provider(u=>u.pathname.includes('/payments/')?{payment}:{order:paidOrder});
 assert.deepEqual(await client.inspectReservation(intent,checkout),{status:'paid',payment:verified});
 assert.equal(calls.some(x=>x.path.endsWith('/payments/pay')),true);
});
test('multiple or malformed tenders, wrong order and pending payment are not treated as paid or absent',async()=>{
 for(const o of [{...order,tenders:[{},{}]},{...order,tenders:[{amount_money:money}]},{...order,reference_id:'wrong'},{...order,state:'COMPLETED'}]){
  const {client}=provider(()=>({order:o}));await assert.rejects(client.inspectReservation(intent,checkout));
 }
 const {client}=provider(u=>u.pathname.includes('/payments/')?{payment:{...payment,status:'PENDING'}}:{order:paidOrder});
 await assert.rejects(client.inspectReservation(intent,checkout));
});
test('deletion checks order both before and after; a racing payment is recovered',async()=>{
 let deleted=false;
 const {client,calls}=provider((u,method)=>{
  if(method==='DELETE'){deleted=true;return {id:link.id}}
  if(u.pathname.includes('/payments/'))return {payment};
  return {order:deleted?paidOrder:order};
 });
 assert.deepEqual(await client.closeReservationLink(intent,checkout),{status:'paid',payment:verified});
 assert.equal(calls.filter(x=>x.method==='DELETE').length,1);
});
test('successful cancellation does not claim a refund or remove payment-channel protection',async t=>{
 const l=journal(t);l.markCreated('booking',checkout);let deleted=false;
 const {client}=provider((u,method)=>{
  if(method==='DELETE'){deleted=true;return {id:link.id,cancelled_order_id:order.id}}
  return {order:deleted?{...order,state:'CANCELED'}:order};
 });
 let eligible=false;const flow=createHostedCheckoutRecovery({ledger:l,square:client,assertClosureEligible:()=>{if(!eligible)throw Error('hold active')},finalize:()=>{throw Error('unexpected')}});
 await assert.rejects(flow.close('booking'));assert.equal(deleted,false);
 eligible=true;assert.deepEqual(await flow.close('booking'),{status:'cancelled_no_tender'});
 assert.equal(l.get('booking').closeState,'closed');assert.equal(l.get('booking').state,'created');
 await assert.rejects(flow.close('booking'));assert.throws(()=>l.markSubmitted('booking'));
});
test('lost deletion acknowledgement remains review and later provider proof finalizes without repeat DELETE',async t=>{
 const l=journal(t);l.markCreated('booking',checkout);let deletes=0,finalized=0;
 const flow=createHostedCheckoutRecovery({ledger:l,square:{async closeReservationLink(){deletes++;throw Error('lost')},async inspectReservation(){return {status:'paid',payment:verified}}},assertClosureEligible:()=>{},finalize:(id,p)=>{assert.equal(id,'booking');assert.equal(p,'pay');finalized++;return {confirmed:false,refundPending:true}}});
 assert.deepEqual(await flow.close('booking'),{status:'pending_review'});
 assert.equal(l.get('booking').closeState,'review');await assert.rejects(flow.close('booking'));
 assert.deepEqual(await flow.reconcile('booking'),{status:'paid',disposition:{confirmed:false,refundPending:true}});
 assert.equal(l.get('booking').closeState,'paid');assert.equal(deletes,1);assert.equal(finalized,1);
});
