import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {reconcilePaymentHistory} from './shared-payment-reconciliation.mjs';
const owner={role:'owner',id:'owner-a'},m=60000,pickup=1000*m,now=pickup-120*m;
function fixture(t,env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_SHARED_LEDGER_ENABLED:'true'}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage},env);
 const command=(id,action,expectedRevision,input={},at=now)=>c.execute({id,action,expectedRevision,input,commandId:id+'-'+action},at);
 const standard=(id='s',fare=3500)=>command(id,'standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:0,fareCents:fare,paymentMethod:'cash'});
 const excursion=(id='e')=>{
  assert.equal(command(id,'request',0,{pickupMs:pickup,durationMinutes:120,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}).ok,true);
  return command(id,'approve',1,{repositionMinutes:0,bufferMinutes:0});
 };
 const terms=(id='s',amount=1000,rev=1,at=now)=>c.configureStandardReservation({bookingId:id,commandId:'terms-'+id+'-'+rev,expectedRevision:rev,reservationRequiredCents:amount,actor:owner},at);
 const receipt=(over={},at=now+m)=>c.recordSharedReservation({bookingId:'s',commandId:'receipt-1',expectedRevision:2,method:'cash',reference:'cash-1',amountCents:400,confirmedReceived:true,actor:owner,...over},at);
 const h=(id='s',at=now+m)=>c.readUnifiedPaymentHistory(id,at);
 return {db,c,command,standard,excursion,terms,receipt,h};
}
function adapter(f,purpose='reservation',attempt='a',bookingId='s',amountCents=600,revision=3,at=now+m){
 const claim={bookingId,attemptId:attempt,expectedRevision:revision,purpose,amountCents,bookingReference:'ref-'+attempt,idempotencyKey:'key-'+attempt,actor:owner};
 const url='https://sandbox.square.link/u/'+attempt,orderId='order-'+attempt,linkId='link-'+attempt,reference='payment-'+attempt,locationId='sandbox-location';
 const money={amount:amountCents,currency:'USD'};let wrong=false,requests=[];
 const fetcher=async(url,options)=>{
  requests.push({url,method:options.method});
  if(url.endsWith('/online-checkout/payment-links'))return Response.json({payment_link:{id:linkId,order_id:orderId,url:'https://sandbox.square.link/u/'+attempt}});
  if(url.includes('/orders/'))return Response.json({order:{id:orderId,location_id:locationId,reference_id:claim.bookingReference,total_money:money,state:'OPEN'}});
  if(url.includes('/payments/'))return Response.json({payment:{id:reference,order_id:orderId,location_id:wrong?'wrong':locationId,status:'COMPLETED',amount_money:money,total_money:money}});
  throw Error('Unexpected request');
 };
 return {claim,reference,requests,setWrong:()=>wrong=true,begin:()=>f.c.beginSharedSquareCheckout(claim,at),transport:()=>f.c.sharedSquareTransport(attempt,{accessToken:'mock',locationId,apiVersion:'mock',fetcher}),create:()=>f.c.createSharedSquareLink({attemptId:attempt,actor:owner},at,f.c.sharedSquareTransport(attempt,{accessToken:'mock',locationId,apiVersion:'mock',fetcher})),verify:(at=now+2*m)=>f.c.verifySharedSquarePayment({attemptId:attempt,paymentId:reference,actor:owner},at,f.c.sharedSquareTransport(attempt,{accessToken:'mock',locationId,apiVersion:'mock',fetcher}),()=>at)};
}
test('actual sandbox transport verifies order, location, amount and payment; mixed reservation consumes exactly once',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();
 const a=adapter(f);a.begin();assert.equal(a.begin().intent.amountCents,600);
 assert.equal(f.h().collectibleCents,0);assert.throws(()=>f.receipt({commandId:'second',expectedRevision:3,reference:'second',amountCents:600}),/unavailable/);
 assert.throws(()=>f.c.paymentIntents.prepare({bookingId:'s',purpose:'balance',amountCents:600,cardId:'card',customerId:'customer',bookingReference:'s',consentId:'consent',authorized:true,idempotencyKey:'legacy'}),/Shared checkout/);
 await a.create();await assert.rejects(a.create(),/reconciliation/);
 const result=await a.verify();assert.equal(result.applied,true);assert.equal(result.booking.paidCents,1000);assert.equal(result.reservationOutstandingCents,0);
 const count=a.requests.length;assert.deepEqual(await a.verify(),result);assert.equal(a.requests.length,count);assert.equal(f.h().summary.reservationPaidCents,1000);
});
test('Square partial balances may be combined with manual tender or later distinct Square attempts',async t=>{
 const f=fixture(t);f.standard();f.command('s','standard_start',1,{},pickup);f.command('s','standard_finish',2,{},pickup+20*m);
 const a=adapter(f,'balance','b','s',1000,3,pickup+21*m);
 a.begin();await a.create();assert.equal((await a.verify(pickup+21*m)).balanceCents,2500);
 const b=adapter(f,'balance','c','s',1000,4,pickup+22*m);b.begin();await b.create();assert.equal((await b.verify(pickup+22*m)).balanceCents,1500);
 const result=f.c.recordSharedBalance({bookingId:'s',commandId:'last',expectedRevision:5,method:'cash',reference:'last-ref',amountCents:1500,actor:owner},pickup+23*m);assert.equal(result.booking.paymentStatus,'paid');assert.equal(f.h('s',pickup+24*m).summary.farePaidCents,3500);
});
test('provider mismatch blocks another collection',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();const a=adapter(f);a.begin();await a.create();a.setWrong();await assert.rejects(a.verify(),/not verified/);assert.equal(f.h().collectibleCents,0);assert.equal(f.h().summary.farePaidCents,400);
 const b=adapter(f,'reservation','other');assert.throws(b.begin,/unavailable/);
});
test('late verified provider receipt is retained for review and never confirms an expired excursion',async t=>{
 const f=fixture(t);const e=f.excursion();const a=adapter(f,'reservation','late','e',6000,2);a.begin();await a.create();
 const result=await a.verify(e.booking.holdExpiresMs);assert.equal(result.applied,false);assert.equal(result.receivedCents,6000);assert.equal(f.h('e',e.booking.holdExpiresMs).unappliedSquareCents,6000);assert.equal(f.h('e',e.booking.holdExpiresMs).collectibleCents,0);
 assert.equal(f.db.prepare('SELECT state FROM shared_square_checkouts').get().state,'late');
 assert.deepEqual(await a.verify(),result);
});
test('manual refund records partial then full refund only against the original receipt, without reopening collection',t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();f.command('s','standard_cancel',3,{},now+2*m);
 const refund={bookingId:'s',commandId:'refund-1',expectedRevision:4,paymentReference:'cash-1',reference:'refund-ref-1',amountCents:200,confirmedReturned:true,actor:owner};
 assert.throws(()=>f.c.recordSharedManualRefund({...refund,confirmedReturned:false},now+3*m),/Confirmed refund/);
 const first=f.c.recordSharedManualRefund(refund,now+3*m);assert.equal(first.booking.refundDueCents,200);assert.deepEqual(f.c.recordSharedManualRefund(refund,now+3*m),first);
 const second=f.c.recordSharedManualRefund({...refund,commandId:'refund-2',reference:'refund-ref-2',expectedRevision:5},now+4*m);assert.equal(second.booking.refundStatus,'completed');
 const h=f.h('s',now+5*m);assert.equal(h.summary.grossCollectedCents,400);assert.equal(h.summary.refundedCents,400);assert.equal(h.collectibleCents,0);
});
test('Square refund is read-only and must match a completed refund to exact original receipt',async t=>{
 const f=fixture(t);f.standard();f.terms('s',600);const a=adapter(f,'reservation','card','s',600,2);a.begin();await a.create();await a.verify();
 f.command('s','standard_cancel',3,{},now+3*m);
 const refund={bookingId:'s',commandId:'refund',expectedRevision:4,paymentReference:a.reference,reference:'square-refund',amountCents:600,actor:owner};
 assert.throws(()=>f.c.recordSharedManualRefund({...refund,confirmedReturned:true},now+4*m),/unavailable/);
 let status='PENDING',calls=0;
 const fetcher=async(url,opt)=>{calls++;assert.equal(opt.method,'GET');assert.ok(url.startsWith('https://connect.squareupsandbox.com/v2/refunds/'));return Response.json({refund:{id:refund.reference,payment_id:a.reference,location_id:'sandbox-location',amount_money:{amount:600,currency:'USD'},status}})};
 const verify=()=>f.c.verifySharedSquareRefund(refund,now+4*m,{accessToken:'mock',locationId:'sandbox-location',apiVersion:'mock',fetcher,clock:()=>now+4*m});
 await assert.rejects(verify(),/not verified/);status='COMPLETED';assert.equal((await verify()).booking.refundStatus,'completed');assert.equal(f.h().summary.refundedCents,600);assert.equal(calls,2);
});
test('production cannot create or verify a shared checkout or refunds',async t=>{
 const f=fixture(t,{EXCURSION_ENVIRONMENT:'production',EXCURSION_SHARED_LEDGER_ENABLED:'true'});const a=adapter(f);assert.throws(a.begin,/disabled/);assert.throws(a.transport,/disabled/);await assert.rejects(f.c.verifySharedSquarePayment({attemptId:'a',paymentId:'x',actor:owner},now,{}),/disabled/);
});
test('late Square refund is independently verified and recorded without altering booked payment totals',async t=>{
 const f=fixture(t);const e=f.excursion();const a=adapter(f,'reservation','late-refund','e',6000,2);a.begin();await a.create();await a.verify(e.booking.holdExpiresMs);
 const r={bookingId:'e',commandId:'late-refund',expectedRevision:2,paymentReference:a.reference,reference:'late-refund-ref',amountCents:6000,actor:owner};
 const nowLate=e.booking.holdExpiresMs+1;
 const fetcher=async(url,opt)=>{assert.equal(opt.method,'GET');return Response.json({refund:{id:r.reference,payment_id:a.reference,location_id:'sandbox-location',amount_money:{amount:6000,currency:'USD'},status:'COMPLETED'}})};
 const verify=()=>f.c.verifySharedSquareRefund(r,nowLate,{accessToken:'mock',locationId:'sandbox-location',apiVersion:'mock',fetcher,clock:()=>nowLate});
 const result=await verify();assert.equal(result.lateRefundRemainingCents,0);assert.deepEqual(await verify(),result);
 const h=f.h('e',nowLate);assert.equal(h.unappliedSquareCents,0);assert.equal(h.summary.grossCollectedCents,0);assert.equal(h.collectibleCents,0);assert.equal(h.lateRefunds.length,1);
});
test('lost link creation response keeps durable submission fenced; retry cannot create again',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();const a=adapter(f);a.begin();
 let attempts=0;
 const square={createReservationLink:async()=>{attempts++;throw Error('unknown outcome')}};
 const create=()=>f.c.createSharedSquareLink({attemptId:'a',actor:owner},now+m,square);
 await assert.rejects(create(),/unknown outcome/);await assert.rejects(create(),/reconciliation/);
 assert.equal(attempts,1);assert.equal(f.h().collectibleCents,0);
 assert.equal(f.db.prepare('SELECT state FROM shared_square_checkouts').get().state,'submitted');
});
test('lost creation response can recover exact existing link without another create request',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();const a=adapter(f);a.begin();
 await assert.rejects(()=>f.c.createSharedSquareLink({attemptId:'a',actor:owner},now+m,{createReservationLink:async()=>{throw Error('lost')}}),/lost/);
 const methods=[],link={id:'link-a',order_id:'order-a',url:'https://sandbox.square.link/u/a'};
 let noMatch=true;
 const fetcher=async(url,options)=>{methods.push(options.method);if(url.includes('payment-links?'))return Response.json({payment_links:noMatch?[]:[link]});return Response.json({order:{id:'order-a',location_id:'sandbox-location',reference_id:'ref-a',total_money:{amount:600,currency:'USD'},state:'OPEN'}})};
 const square=f.c.sharedSquareTransport('a',{accessToken:'mock',locationId:'sandbox-location',apiVersion:'mock',fetcher});
 await assert.rejects(()=>f.c.recoverSharedSquareLink({attemptId:'a',actor:owner},now+m,square),/unique match/);assert.equal(f.h().collectibleCents,0);
 noMatch=false;const result=await f.c.recoverSharedSquareLink({attemptId:'a',actor:owner},now+m,square);assert.equal(result.state,'created');assert.ok(methods.every(m=>m==='GET'));
 assert.equal((await a.verify()).booking.paidCents,1000);
});
test('checkout closure uses one DELETE at most; lost response is recovered by inspecting cancelled order',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();const a=adapter(f);a.begin();await a.create();
 let deleted=0,closed=false;
 const fetcher=async(url,options)=>{if(options.method==='DELETE'){deleted++;closed=true;throw Error('lost response')};return Response.json({order:{id:'order-a',location_id:'sandbox-location',reference_id:'ref-a',total_money:{amount:600,currency:'USD'},state:closed?'CANCELED':'OPEN',tenders:[]}})};
 const square=f.c.sharedSquareTransport('a',{accessToken:'mock',locationId:'sandbox-location',apiVersion:'mock',fetcher});
 const close=()=>f.c.closeSharedSquareLink({attemptId:'a',actor:owner},now+m,square,()=>now+m);
 await assert.rejects(close,/reconcile/);assert.equal(f.h().collectibleCents,0);
 assert.equal((await close()).status,'closed');assert.equal((await close()).status,'closed');assert.equal(deleted,1);assert.equal(f.h().collectibleCents,600);
});
test('closure racing with a verified payment applies payment instead of releasing the collection claim',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();const a=adapter(f);a.begin();await a.create();
 const fetcher=async(url,options)=>{assert.equal(options.method,'GET');const money={amount:600,currency:'USD'};if(url.includes('/payments/'))return Response.json({payment:{id:a.reference,order_id:'order-a',location_id:'sandbox-location',status:'COMPLETED',amount_money:money,total_money:money}});return Response.json({order:{id:'order-a',location_id:'sandbox-location',reference_id:'ref-a',total_money:money,state:'COMPLETED',tenders:[{payment_id:a.reference,amount_money:money}]}})};
 const square=f.c.sharedSquareTransport('a',{accessToken:'mock',locationId:'sandbox-location',apiVersion:'mock',fetcher});
 const result=await f.c.closeSharedSquareLink({attemptId:'a',actor:owner},now+m,square,()=>now+m);assert.equal(result.status,'paid');assert.equal(result.result.booking.paidCents,1000);assert.equal(f.h().collectibleCents,0);
});
test('prepared checkout can be abandoned without network; submitted cannot be abandoned',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();const a=adapter(f);a.begin();
 assert.equal((await f.c.closeSharedSquareLink({attemptId:'a',actor:owner},now+m,{})).status,'closed');assert.equal(f.h().collectibleCents,600);
 const b=adapter(f,'reservation','second');b.begin();await assert.rejects(()=>f.c.createSharedSquareLink({attemptId:'second',actor:owner},now+m,{createReservationLink:async()=>{throw Error('lost')}}),/lost/);
 await assert.rejects(()=>f.c.closeSharedSquareLink({attemptId:'second',actor:owner},now+m,{}),/recovery required/);assert.equal(f.h().collectibleCents,0);
});
test('shared owner view and owned rider view reflect exact partial payments but never expose rider-facing references',async t=>{
 const f=fixture(t);f.standard();f.terms();f.receipt();
 f.db.prepare('INSERT INTO booking_rider_owners VALUES (?,?)').run('s','rider-one');
 const rider={role:'rider',id:'rider-one'},stranger={role:'rider',id:'rider-two'};
 let v=f.c.readSharedRiderPayment('s',rider,now+m);assert.equal(v.reservationDueCents,600);assert.equal(v.receivedCents,400);assert.equal(v.balanceDueCents,0);assert.equal(v.receipts,undefined);
 assert.equal(f.c.readSharedRiderPayment('s',stranger,now+m),null);
 assert.throws(()=>f.c.readSharedOwnerPayment('s',rider,now+m),/owner/);
 const a=adapter(f);a.begin();v=f.c.readSharedRiderPayment('s',rider,now+m);assert.equal(v.status,'review_required');assert.equal(v.reservationDueCents,0);
 await a.create();await a.verify();v=f.c.readSharedRiderPayment('s',rider,now+m);assert.equal(v.paymentMethod,'mixed');assert.equal(v.reservationPaidCents,1000);
 assert.equal(f.c.readSharedOwnerPayment('s',owner,now+m).receipts.length,2);
});
test('manual balance gateway requires an explicit received-funds acknowledgment',t=>{
 const f=fixture(t);f.standard();f.command('s','standard_start',1,{},pickup);f.command('s','standard_finish',2,{},pickup+20*m);
 const input={bookingId:'s',commandId:'received',expectedRevision:3,method:'cash',reference:'balance-ref',amountCents:3500,actor:owner};
 assert.throws(()=>f.c.recordAcknowledgedSharedBalance(input,pickup+21*m),/Confirmed manual/);
 assert.equal(f.c.recordAcknowledgedSharedBalance({...input,confirmedReceived:true},pickup+21*m).booking.paymentStatus,'paid');
});

test('integrated finance and rider views preserve actual partial and mixed receipts without a second collectible balance',async t=>{
 const {readFinancialPage,readRiderPayment}=await import('./financial-reconciliation.mjs');
 const f=fixture(t);f.standard();f.terms();f.receipt();
 let page=readFinancialPage(f.c.sql,{shared:true,now:now+m});
 const row=page.items.find(v=>v.bookingId==='s');assert.equal(row.recordedReceiptsCents,400);assert.equal(row.reservationDueCents,600);assert.equal(row.reviewRequired,false);
 assert.equal(readRiderPayment(f.c.sql,'s',{shared:true,now:now+m}).reservationDueCents,600);
 const a=adapter(f);a.begin();page=readFinancialPage(f.c.sql,{shared:true,now:now+m});assert.equal(page.items.find(v=>v.bookingId==='s').reviewRequired,true);assert.equal(page.pageTotals.reservationDueCents,0);
 await a.create();await a.verify();page=readFinancialPage(f.c.sql,{shared:true,now:now+m});assert.equal(page.items.find(v=>v.bookingId==='s').paymentMethod,'mixed');assert.equal(page.pageTotals.recordedReceiptsCents,1000);assert.equal(page.pageTotals.missingFeeCount,1);
});

test('shared live refund execution derives amount, restores same provider claim after lost response and never refunds twice',async t=>{
 const {runSharedRefund}=await import('./production-refunds.mjs');
 const f=fixture(t);f.standard();f.terms('s',600);const a=adapter(f,'reservation','card','s',600,2);a.begin();await a.create();await a.verify();f.command('s','standard_cancel',3,{},now+3*m);
 const gates='ADMIN_ENABLED SHARED_DISPATCH_READY STANDARD_BOOKINGS_READY LEGACY_BOOKINGS_FENCED TRANSACTIONAL_PROFILE_READY LEGACY_PROFILE_FENCED GENERAL_REQUEST_ENABLED OWNER_REVIEW_READY OPERATIONAL_TIMING_ENABLED LIVE_PAYMENT_ENABLED LIVE_PAYMENTS_READY STANDARD_MANUAL_READY MANUAL_OWNER_ENABLED MANUAL_OWNER_READY SHARED_LEDGER_ENABLED SHARED_LEDGER_READY LIVE_REFUNDS_ENABLED STANDARD_SETTLEMENT_ENABLED STANDARD_SETTLEMENT_READY STANDARD_HOSTED_PAYMENT_ENABLED'.split(' ').map(k=>'EXCURSION_'+k);
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_OWNER_EMAIL:'owner@example.test',SQUARE_LIVE_LOCATION_ID:'sandbox-location',...Object.fromEntries(gates.map(k=>[k,'true']))},actor={role:'owner',id:env.EXCURSION_OWNER_EMAIL};f.c.env=env;
 const submitted=[];const squareFactory=()=>({refundShared:async b=>{submitted.push(b);assert.equal(b.amountCents,600);if(submitted.length===1)throw Error('lost response');return {reference:'refund-live',paymentId:a.reference,amountCents:600,status:'COMPLETED',verified:true}},readSharedRefund:()=>assert.fail('unexpected provider read')});
 const run=()=>runSharedRefund({env,coordinator:f.c,actor,bookingId:'s',paymentReference:a.reference,expectedRevision:4,clock:()=>now+4*m,squareFactory});
 await assert.rejects(run(),/lost response/);assert.equal(f.db.prepare('SELECT state FROM shared_refund_attempts').get().state,'SUBMITTED');
 assert.deepEqual(await run(),{status:'completed'});assert.deepEqual(submitted[0],submitted[1]);
 assert.equal(f.h().summary.refundedCents,600);assert.equal(f.db.prepare('SELECT state FROM shared_refund_attempts').get().state,'APPLIED');
 await assert.rejects(run(),/stale|qualifying|refundable/);assert.equal(submitted.length,2);
});
