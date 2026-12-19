import {FeeSync} from './fee-sync.mjs';
import {recoverSubmittedPayment,applyRecoveredBalance} from './payment-recovery.mjs';
import {createPaymentService} from './payment-service.mjs';
import {normalizeSquareFees,refreshSquareFee} from './square-fees.mjs';
import {createSquareSandbox} from './square-sandbox.mjs';
import {createRiderReceiptGateway} from './rider-receipt-gateway.mjs';
import {riderReceiptModel} from './rider-receipt.mjs';
import {createStandardSettlementGateway} from './standard-settlement-gateway.mjs';
import {createDriverSettlementGateway,settleThroughCoordinator} from './driver-settlement.mjs';
import {createDriverPaymentGateway} from './driver-payment-gateway.mjs';
import {createAdminFinanceGateway} from './admin-finance-gateway.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {readFinancialPage,readDriverPayment} from './financial-reconciliation.mjs';
const m=60000,pickup=1000*m,now=pickup-120*m;
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage});
 const cmd=(id,action,expectedRevision,input={},at=now)=>c.execute({id,action,expectedRevision,input,commandId:id+'-'+action},at);
 const standard=(id,method='square',start=pickup)=>{
  assert.equal(cmd(id,'standard_reserve',0,{startMs:start,endMs:start+30*m,bufferMs:0,fareCents:1500,paymentMethod:method}).ok,true);
  assert.equal(cmd(id,'standard_start',1,{},start).ok,true);
  assert.equal(cmd(id,'standard_finish',2,{},start+20*m).ok,true);
 };
 const prepare=(id,purpose,amountCents)=>{
  c.paymentIntents.prepare({bookingId:id,purpose,cardId:'private-card',customerId:'private-customer',amountCents,bookingReference:id,consentId:'private-consent',authorized:true,idempotencyKey:id+'-'+purpose});
 };
 const verify=(id,purpose,amountCents,reference)=>{
  c.paymentIntents.markSubmitted(id,purpose);
  c.paymentIntents.markVerified(id,purpose,{reference,amountCents,verified:true,method:'square'});
 };
 return {db,c,cmd,standard,prepare,verify,read:options=>readFinancialPage(c.sql,options)};
}
test('standard financial view separates unpaid, confirmed and pending Square amounts without exposing card identifiers',t=>{
 const f=fixture(t);
 f.standard('a');f.standard('b','cash',pickup+60*m);f.standard('c','square',pickup+120*m);
 f.c.recordStandardTender({bookingId:'b',reference:'receipt',method:'cash',amountCents:1500,confirmedBy:'private-operator'},pickup+81*m);
 f.prepare('c','balance',1500);f.verify('c','balance',1500,'private-provider-reference');
 const view=f.read();
 assert.deepEqual(view.items.map(x=>x.status),['balance_due','paid','review_required']);
 assert.deepEqual(view.items[2].issues,['square_balance_unapplied']);
 assert.equal(view.pageTotals.recordedReceiptsCents,1500);
 assert.equal(view.pageTotals.recordedOutstandingCents,3000);
 assert.equal(view.pageTotals.unappliedVerifiedCents,1500);
 assert.equal(view.pageTotals.reviewCount,1);
 for(const token of ['private-card','private-customer','private-consent','private-operator','private-provider-reference'])assert.equal(JSON.stringify(view).includes(token),false);
 f.c.finalizeStandardSquare({bookingId:'c',paymentReference:'private-provider-reference'},pickup+141*m);
 const settled=f.read();assert.equal(settled.items[2].status,'paid');
 assert.equal(settled.pageTotals.recordedReceiptsCents,3000);
 assert.equal(settled.pageTotals.unappliedVerifiedCents,0);
});
test('uncertain Square submissions are review-required and never presented as normal collection',t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);
 assert.equal(f.read().items[0].status,'review_required');
 assert.deepEqual(f.read().items[0].issues,['square_balance_prepared']);
 f.c.paymentIntents.markSubmitted('a','balance');
 assert.deepEqual(f.read().items[0].issues,['square_balance_submitted']);
});
test('failed reservation confirmation displays provider receipts and refund obligation exactly once',t=>{
 const f=fixture(t),id='a';
 assert.equal(f.cmd(id,'request',0,{pickupMs:pickup,durationMinutes:60,passengers:1,itinerary:{type:'destination',pickup:'PRIVATE A',dropoff:'PRIVATE B',description:'PRIVATE TOUR'}}).ok,true);
 assert.equal(f.cmd(id,'approve',1,{repositionMinutes:0,bufferMinutes:0}).ok,true);
 assert.equal(f.read().items[0].status,'reservation_due');
 assert.equal(f.read().pageTotals.reservationDueCents,6000);
 const a=f.c.paymentAttempts,attemptId='attempt-a';
 a.begin({bookingId:id,riderId:'private-rider',attemptId});
 a.advance({bookingId:id,attemptId,from:'started',to:'card_verified',value:'private-card'});
 a.advance({bookingId:id,attemptId,from:'card_verified',to:'consent_recorded',value:'private-consent'});
 f.prepare(id,'reservation',6000);f.verify(id,'reservation',6000,'reservation-ref');
 a.advance({bookingId:id,attemptId,from:'consent_recorded',to:'payment_verified',value:'reservation-ref'});
 assert.deepEqual(f.c.finalizeReservationPayment({bookingId:id,attemptId,paymentReference:'reservation-ref'},pickup),{confirmed:false,refundPending:true});
 let view=f.read();assert.equal(view.items[0].status,'refund_pending');assert.equal(view.pageTotals.recordedReceiptsCents,6000);assert.equal(view.pageTotals.refundDueCents,6000);assert.equal(view.pageTotals.reservationDueCents,0);assert.equal(view.pageTotals.unappliedVerifiedCents,0);assert.equal(JSON.stringify(view).includes('PRIVATE'),false);
 f.db.exec("UPDATE refund_queue SET state='review'");
 assert.equal(f.read().items[0].status,'review_required');
 f.db.exec("CREATE TABLE reservation_refunds (payment_id TEXT PRIMARY KEY, booking_id TEXT, state TEXT, refund_ref TEXT); INSERT INTO reservation_refunds VALUES ('reservation-ref','a','COMPLETED','refund-ref')");
 f.c.completeQueuedRefund(id,'reservation-ref');
 view=f.read();assert.equal(view.items[0].status,'refunded');assert.equal(view.pageTotals.recordedReceiptsCents,6000);assert.equal(view.pageTotals.recordedRefundsCents,6000);assert.equal(view.pageTotals.refundDueCents,0);
});
test('pagination is bounded, totals cover only displayed page and legacy rides are excluded from tracked balances',t=>{
 const f=fixture(t);
 assert.equal(f.cmd('a','standard_reserve',0,{startMs:pickup,endMs:pickup+30*m,bufferMs:0}).ok,true);
 f.standard('b','cash',pickup+60*m);f.standard('c','venmo',pickup+120*m);
 const first=f.read({limit:2});
 assert.deepEqual(first.items.map(x=>x.status),['untracked','balance_due']);assert.equal(first.nextCursor,'b');assert.equal(first.pageTotals.recordedOutstandingCents,1500);
 const second=f.read({limit:2,after:first.nextCursor});
 assert.deepEqual(second.items.map(x=>x.bookingId),['c']);assert.equal(second.nextCursor,null);assert.equal(second.pageTotals.recordedOutstandingCents,1500);
 assert.throws(()=>f.read({limit:101}));assert.throws(()=>f.read({after:42}));
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM booking_state').get().n,3);
});

test('verified excursion deposit and balance are counted once across the lifecycle',q=>{
 const f=fixture(q),id='a';
 assert.equal(f.cmd(id,'request',0,{pickupMs:pickup,durationMinutes:120,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}).ok,true);
 assert.equal(f.cmd(id,'approve',1,{repositionMinutes:0,bufferMinutes:0}).ok,true);
 const a=f.c.paymentAttempts,attemptId='attempt-a';
 a.begin({bookingId:id,riderId:'r',attemptId});
 a.advance({bookingId:id,attemptId,from:'started',to:'card_verified',value:'private-card'});
 a.advance({bookingId:id,attemptId,from:'card_verified',to:'consent_recorded',value:'private-consent'});
 f.prepare(id,'reservation',6000);f.verify(id,'reservation',6000,'reservation-ref');
 a.advance({bookingId:id,attemptId,from:'consent_recorded',to:'payment_verified',value:'reservation-ref'});
 assert.equal(f.c.finalizeReservationPayment({bookingId:id,attemptId,paymentReference:'reservation-ref'},now+m).confirmed,true);
 assert.equal(f.read().items[0].status,'deposit_received');
 assert.equal(f.cmd(id,'start',3,{driverPresentMs:pickup},pickup).ok,true);
 assert.equal(f.cmd(id,'finish',4,{},pickup+120*m).ok,true);
 assert.equal(f.read().items[0].status,'balance_due');
 assert.equal(f.read().pageTotals.recordedOutstandingCents,6000);
 f.prepare(id,'balance',6000);f.verify(id,'balance',6000,'balance-ref');
 assert.equal(f.read().items[0].status,'review_required');
 const input={bookingId:id,reference:'balance-ref',method:'square',amountCents:6000,expectedRevision:5};
 assert.throws(()=>f.c.settleExcursionBalance({...input,expectedRevision:4},pickup+121*m));
 assert.throws(()=>f.c.settleExcursionBalance({...input,amountCents:5999},pickup+121*m));
 assert.throws(()=>f.c.settleExcursionBalance({...input,reference:'unverified'},pickup+121*m));
 assert.equal(f.c.settleExcursionBalance(input,pickup+121*m).ok,true);
 assert.equal(f.c.settleExcursionBalance(input,pickup+122*m).revision,6);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM excursion_balance_settlements').get().n,1);
 const view=f.read();assert.equal(view.items[0].status,'paid');assert.equal(view.pageTotals.recordedReceiptsCents,12000);assert.equal(view.pageTotals.unappliedVerifiedCents,0);assert.equal(view.pageTotals.recordedOutstandingCents,0);
});
test('missing financial evidence is marked for review rather than accepted as paid',t=>{
 const f=fixture(t);f.standard('a','cash');
 f.c.recordStandardTender({bookingId:'a',reference:'receipt',method:'cash',amountCents:1500,confirmedBy:'operator'},pickup+21*m);
 f.db.exec('DELETE FROM standard_payment_settlements');
 const item=f.read().items[0];
 assert.equal(item.status,'review_required');assert.equal(item.underlyingStatus,'paid');assert.deepEqual(item.issues,['settlement_record_mismatch']);
});

test('admin gateway reads authoritative coordinator records end to end without mutating booking',async t=>{
 const f=fixture(t);f.standard('a');
 const gateway=createAdminFinanceGateway({authenticate:async()=>({id:'admin',role:'admin'})});
 const env={RESERVATION_LOCK:{getByName(name){assert.equal(name,'BIG_RED');return f.c}}};
 const res=await gateway(new Request('https://example.test/internal/admin/finance?limit=1'),env);
 assert.equal(res.status,200);const data=await res.json();
 assert.deepEqual(data,f.read({limit:1}));assert.equal(data.items[0].status,'balance_due');
 assert.equal(data.items[0].revision,3);assert.equal(data.pageTotals.recordedOutstandingCents,1500);
});

test('driver payment view is scoped to one booking and excludes admin and provider details',t=>{
 const f=fixture(t);f.standard('a');f.standard('b','cash',pickup+60*m);
 f.prepare('a','balance',1500);f.verify('a','balance',1500,'private-provider-reference');
 const v=readDriverPayment(f.c.sql,'a');
 assert.equal(v.bookingId,'a');assert.equal(v.status,'review_required');assert.equal(v.reviewRequired,true);
 assert.equal(v.recordedOutstandingCents,1500);
 for(const k of ['issues','unappliedVerifiedCents','settledMs','pageTotals'])assert.equal(k in v,false);
 assert.equal(JSON.stringify(v).includes('private-provider-reference'),false);
 assert.equal(readDriverPayment(f.c.sql,'missing'),null);
 assert.throws(()=>readDriverPayment(f.c.sql,''));
});

test('driver payment gateway enforces role and booking authorization before private read',async t=>{
 const f=fixture(t);f.standard('a');
 let reads=0;
 const env={RESERVATION_LOCK:{getByName(){reads++;return f.c}}};
 const req=id=>new Request('https://example.test/internal/driver/payment?id='+id);
 const run=(role,allowed,id='a')=>createDriverPaymentGateway({authenticate:async()=>({id:'operator',role}),authorize:async()=>allowed})(req(id),env);
 assert.equal((await run('rider',true)).status,403);
 assert.equal((await run('driver',false)).status,404);
 assert.equal(reads,0);
 const res=await run('driver',true);assert.equal(res.status,200);assert.deepEqual(await res.json(),readDriverPayment(f.c.sql,'a'));
 assert.equal((await run('driver',true,'missing')).status,404);
});

test('driver settlement gateway records actual tender once and rejects stale revision',async t=>{
 const f=fixture(t);f.standard('a','cash');
 const env={RESERVATION_LOCK:{getByName(){return f.c}}};
 const gateway=createDriverSettlementGateway({authenticate:async()=>({id:'operator',role:'driver',csrfVerified:true}),authorize:async()=>true,resolveReceipt:async()=>({verified:true,bookingId:'a',rideKind:'standard',reference:'cash-receipt-a',method:'cash',amountCents:1500}),settle:settleThroughCoordinator});
 const run=revision=>gateway(new Request('https://example.test/internal/driver/settlement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'a',action:'record_received',expectedRevision:revision,confirmedReceived:true})}),env);
 assert.equal((await run(2)).status,409);assert.equal(f.read().items[0].status,'balance_due');
 const res=await run(3);assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,revision:4});
 assert.equal((await run(3)).status,200);assert.equal(f.read().pageTotals.recordedReceiptsCents,1500);
});
test('driver settlement cannot apply unverified Square payment or spoof receipt details',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);
 const env={RESERVATION_LOCK:{getByName(){return f.c}}};
 const gateway=createDriverSettlementGateway({authenticate:async()=>({id:'operator',role:'driver',csrfVerified:true}),authorize:async()=>true,resolveReceipt:async()=>({verified:true,bookingId:'a',rideKind:'standard',reference:'provider-ref',method:'square',amountCents:1500}),settle:settleThroughCoordinator});
 const run=extra=>gateway(new Request('https://example.test/internal/driver/settlement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'a',action:'verify_square',expectedRevision:3,...extra})}),env);
 assert.equal((await run({amountCents:1})).status,400);assert.equal((await run({})).status,409);
 f.verify('a','balance',1500,'provider-ref');
 assert.equal((await run({})).status,200);assert.equal(f.read().items[0].status,'paid');
});
test('driver settlement requires server role, CSRF and booking authorization',async()=>{
 const req=()=>new Request('https://example.test/internal/driver/settlement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'a',action:'record_received',expectedRevision:3,confirmedReceived:true})});
 for(const [actor,allowed,status] of [[{id:'r',role:'rider',csrfVerified:true},true,403],[{id:'d',role:'driver'},true,403],[{id:'d',role:'driver',csrfVerified:true},false,404]]){
 const gateway=createDriverSettlementGateway({authenticate:async()=>actor,authorize:async()=>allowed,resolveReceipt:async()=>{throw Error('must not resolve')},settle:async()=>{throw Error('must not settle')}});
 assert.equal((await gateway(req(),{})).status,status);
 }
});

test('driver settlement gateway records trusted cash receipt exactly once and rejects browser claims',async t=>{
 const f=fixture(t);f.standard('a','cash');
 const env={RESERVATION_LOCK:{getByName(){return f.c}}};
 let verified=true,role='driver',allowed=true;
 const run=createStandardSettlementGateway({authenticate:async()=>({id:'operator',role}),authorize:async()=>allowed,resolveReceipt:async()=>({verified,bookingId:'a',reference:'cash-receipt',method:'cash',amountCents:1500})});
 const body={id:'a',expectedRevision:3,action:'record_received'};
 const send=(b=body)=>run(new Request('https://example.test/internal/driver/standard-settlement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}),env);
 assert.equal((await send({...body,amountCents:1})).status,400);
 role='rider';assert.equal((await send()).status,403);role='driver';
 allowed=false;assert.equal((await send()).status,404);allowed=true;
 verified=false;assert.equal((await send()).status,409);verified=true;
 assert.equal(f.read().items[0].status,'balance_due');
 const res=await send();assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,revision:4});
 assert.equal((await send()).status,200);assert.equal(f.read().items[0].recordedReceiptsCents,1500);
});
test('driver Square settlement cannot substitute an unverified provider receipt',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);
 const env={RESERVATION_LOCK:{getByName(){return f.c}}};
 const run=createStandardSettlementGateway({authenticate:async()=>({id:'operator',role:'driver'}),authorize:async()=>true,resolveReceipt:async()=>({verified:true,bookingId:'a',reference:'square-receipt',method:'square',amountCents:1500})});
 const send=()=>run(new Request('https://example.test/internal/driver/standard-settlement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'a',expectedRevision:3,action:'verify_square'})}),env);
 assert.equal((await send()).status,409);
 f.verify('a','balance',1500,'square-receipt');
 assert.equal((await send()).status,200);assert.equal(f.read().items[0].status,'paid');
});

test('rider receipt gateway enforces ownership and returns only rider-safe receipt fields',async t=>{
 const f=fixture(t);f.standard('a','cash');f.standard('b','square',pickup+60*m);
 f.c.recordStandardTender({bookingId:'a',reference:'private-receipt',method:'cash',amountCents:1500,confirmedBy:'private-operator'},pickup+21*m);
 let reads=0;const env={RESERVATION_LOCK:{getByName(){reads++;return f.c}}};
 const gateway=createRiderReceiptGateway({authenticate:async()=>({id:'rider-a',role:'rider'}),ownsBooking:async({id})=>id==='a'});
 const run=id=>gateway(new Request('https://example.test/internal/rider/payment?id='+id),env);
 assert.equal((await run('b')).status,404);assert.equal(reads,0);
 const res=await run('a');assert.equal(res.status,200);const v=await res.json();
 assert.equal(v.receiptAvailable,true);assert.equal(v.receivedCents,1500);assert.equal(v.balanceDueCents,0);
 assert.equal(JSON.stringify(v).includes('private-'),false);assert.equal('issues' in v,false);
 assert.equal(riderReceiptModel(v).receipt,true);
});
test('rider review state suppresses uncertain amounts and never issues a paid receipt',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);
 const res=await f.c.fetch(new Request('https://coordinator.internal/rider-payment?id=a'));
 const v=await res.json();assert.equal(v.status,'review_required');assert.equal(v.balanceDueCents,null);assert.equal(v.receiptAvailable,false);
 const m=riderReceiptModel(v);assert.equal(m.receipt,false);assert.deepEqual(m.rows,[]);assert.match(m.message,/do not submit another payment/);
});

test('Square fee snapshots track delayed data and adjustments without double counting or exposing fees to riders',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);f.verify('a','balance',1500,'provider-ref');
 f.c.finalizeStandardSquare({bookingId:'a',paymentReference:'provider-ref'},pickup+21*m);
 assert.equal(f.read().pageTotals.missingFeeCount,1);
 const args={ledger:f.c.squareFees,intents:f.c.paymentIntents,bookingId:'a',purpose:'balance'};
 let snapshot=null;
 const square={readProcessingFees:async()=>snapshot};
 assert.equal(await refreshSquareFee({...args,square}),false);
 snapshot={providerUpdatedMs:100,feeCents:75};assert.equal(await refreshSquareFee({...args,square}),true);
 assert.equal(await refreshSquareFee({...args,square}),false);
 snapshot={providerUpdatedMs:200,feeCents:60};assert.equal(await refreshSquareFee({...args,square}),true);
 snapshot={providerUpdatedMs:100,feeCents:75};assert.equal(await refreshSquareFee({...args,square}),false);
 assert.equal(f.read().pageTotals.knownFeeCents,60);assert.equal(f.read().pageTotals.missingFeeCount,0);
 assert.equal(f.read().pageTotals.recordedReceiptsCents,1500);
 assert.equal('knownFeeCents' in readDriverPayment(f.c.sql,'a'),false);
 const v=await (await f.c.fetch(new Request('https://coordinator.internal/rider-payment?id=a'))).json();assert.equal('knownFeeCents' in v,false);
 assert.throws(()=>f.c.squareFees.record({paymentId:'wrong',bookingId:'a',purpose:'balance',providerUpdatedMs:300,feeCents:10}));
});
test('provider fee read validates payment identity and signed adjustments even after refund',async()=>{
 const fee=(type,amount)=>({type,effective_at:'2026-12-18T12:00:00Z',amount_money:{amount,currency:'USD'}});
 assert.equal(normalizeSquareFees({}),null);assert.equal(normalizeSquareFees({processing_fee:[]}),null);
 const payment={id:'p',status:'COMPLETED',location_id:'loc',customer_id:'c',reference_id:'b',amount_money:{amount:6000,currency:'USD'},refunded_money:{amount:6000,currency:'USD'},updated_at:'2026-12-18T12:00:00Z',processing_fee:[fee('INITIAL',200),fee('ADJUSTMENT',-50)]};
 const square=createSquareSandbox({accessToken:'test',locationId:'loc',apiVersion:'2026-01-01',fetcher:async()=>Response.json({payment})});
 assert.equal((await square.readProcessingFees('p',{customerId:'c',bookingReference:'b',amountCents:6000})).feeCents,150);
 await assert.rejects(square.readProcessingFees('p',{customerId:'wrong',bookingReference:'b',amountCents:6000}));
 assert.throws(()=>normalizeSquareFees({processing_fee:[fee('UNKNOWN',10)]}));
});

test('fee sync bounds work, rotates missing records and backs off provider errors',async t=>{
 const f=fixture(t);f.standard('a');f.standard('b','square',pickup+60*m);
 for(const id of ['a','b']){f.prepare(id,'balance',1500);f.verify(id,'balance',1500,id+'-ref')}
 const calls=[];const sync=new FeeSync({coordinator:f.c,square:{readProcessingFees:async id=>{calls.push(id);if(id==='a-ref')throw Error('temporary');return {providerUpdatedMs:100,feeCents:75}}}});
 assert.deepEqual(await sync.run({now:1000,limit:1}),{checked:1,updated:0,unchanged:0,failed:1});
 assert.deepEqual(await sync.run({now:1000,limit:1}),{checked:1,updated:1,unchanged:0,failed:0});
 assert.equal((await sync.run({now:1001})).checked,0);
 assert.equal((await sync.run({now:301000})).failed,1);
 assert.deepEqual(calls,['a-ref','b-ref','a-ref']);assert.equal(f.read().pageTotals.knownFeeCents,75);
});
test('uncertain payment recovery never recharges and applies verified balance exactly once',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);f.c.paymentIntents.markSubmitted('a','balance');
 let reads=0;
 const payments=createPaymentService({ledger:f.c.paymentIntents,resolveIntent:async()=>{throw Error('must not charge')},square:{readPayment:async id=>{reads++;return {reference:id,amountCents:1500,verified:true,method:'square'}}}});
 const args={ledger:f.c.paymentIntents,payments,bookingId:'a',purpose:'balance'};
 assert.equal((await recoverSubmittedPayment({...args,findCandidates:async()=>['x','y']})).status,'review_required');assert.equal(reads,0);
 assert.equal((await recoverSubmittedPayment({...args,findCandidates:async()=>['p']})).status,'verified');assert.equal(reads,1);
 assert.equal(applyRecoveredBalance(f.c,'a',pickup+21*m).status,'applied');
 assert.equal(applyRecoveredBalance(f.c,'a',pickup+22*m).status,'already_applied');
 assert.equal(f.read().pageTotals.recordedReceiptsCents,1500);
});

import {runReconciliationAudit,dispatchScheduledAudit} from './staging-reconciliation-audit.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
const auditEnv={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_RECONCILIATION_AUDIT_ENABLED:'true',RESERVATION_LOCK:{idFromName:n=>n}};
test('scheduled audit detects expired hold and uncertain payment without modifying booking records',t=>{
 const f=fixture(t);const id='a';
 assert.equal(f.cmd(id,'request',0,{pickupMs:pickup,durationMinutes:60,passengers:1,itinerary:{type:'destination',pickup:'PRIVATE A',dropoff:'PRIVATE B',description:'PRIVATE TOUR'}}).ok,true);
 assert.equal(f.cmd(id,'approve',1,{repositionMinutes:0,bufferMinutes:0}).ok,true);
 f.prepare(id,'reservation',6000);f.c.paymentIntents.markSubmitted(id,'reservation');
 const before=f.db.prepare('SELECT * FROM booking_state').all();
 const run=at=>runReconciliationAudit({env:auditEnv,ctx:{id:DRIVER_LOCK_KEY},coordinator:f.c,now:at});
 const result=run(pickup);assert.equal(result.expiredHolds,1);assert.equal(result.unresolvedPayments,1);assert.equal(result.reviewCount,1);assert.equal(result.cycleComplete,true);
 assert.deepEqual(run(pickup),result);assert.deepEqual(f.db.prepare('SELECT * FROM booking_state').all(),before);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
});
test('audit scans at most 25 bookings, resumes and wraps; disabled gate never invokes coordinator',async t=>{
 const f=fixture(t);for(let i=0;i<27;i++)f.standard('b'+String(i).padStart(2,'0'),'cash',pickup+i*60*m);
 const run=at=>runReconciliationAudit({env:auditEnv,ctx:{id:DRIVER_LOCK_KEY},coordinator:f.c,now:at});
 assert.equal(run(pickup).scanned,25);assert.equal(run(pickup+1).scanned,2);assert.equal(run(pickup+2).scanned,25);
 assert.deepEqual(await dispatchScheduledAudit({...auditEnv,EXCURSION_RECONCILIATION_AUDIT_ENABLED:'false'},pickup),{status:'disabled'});
 assert.throws(()=>runReconciliationAudit({env:auditEnv,ctx:{id:'wrong'},coordinator:f.c,now:pickup}));
 let calls=0;const env={...auditEnv,RESERVATION_LOCK:{idFromName:n=>n,get:id=>{assert.equal(id,DRIVER_LOCK_KEY);return {runReconciliationAudit:at=>{calls++;return run(at)}}}}};
 assert.equal((await dispatchScheduledAudit(env,pickup+3)).scanned,2);assert.equal(calls,1);
});

import {readReconciliationAudit} from './staging-reconciliation-audit.mjs';
test('owner reads persisted scheduled audit without triggering it or exposing cursor',t=>{
 const f=fixture(t),env={...auditEnv,EXCURSION_OWNER_EMAIL:'owner@example.test'},ctx={id:DRIVER_LOCK_KEY},actor={role:'owner',id:env.EXCURSION_OWNER_EMAIL};
 const args={env,ctx,actor,coordinator:f.c};
 assert.deepEqual(readReconciliationAudit(args),{status:'awaiting_first_run'});
 assert.throws(()=>readReconciliationAudit({...args,actor:{role:'owner',id:'wrong'}}));
 const result=runReconciliationAudit({...args,now:pickup});
 assert.deepEqual(readReconciliationAudit(args),{status:'executed',...result,totals:{bookings:0,recordedReceiptsCents:0,recordedRefundsCents:0,recordedOutstandingCents:0,refundDueCents:0,knownFeeCents:0,missingFeeCount:0,verifiedSquarePaymentCount:0,reviewCount:0,unappliedVerifiedCents:0,netAfterFeesCents:0}});
 assert.deepEqual(readReconciliationAudit(args),{status:'executed',...result,totals:{bookings:0,recordedReceiptsCents:0,recordedRefundsCents:0,recordedOutstandingCents:0,refundDueCents:0,knownFeeCents:0,missingFeeCount:0,verifiedSquarePaymentCount:0,reviewCount:0,unappliedVerifiedCents:0,netAfterFeesCents:0}});
});

test('hosted fee synchronization verifies original order and preserves refunded payment fee adjustments',async t=>{
 const f=fixture(t);const id='hosted-fee';
 f.db.prepare("INSERT INTO hosted_checkout_intents (booking_id,booking_reference,idempotency_key,intent,state,link_id,order_id,location_id,url,payment_id) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id,'ref','key',JSON.stringify({amountCents:6000}),'verified','link','order','loc','https://sandbox.square.link/u/test','payment');
 let fee=180,stamp=now,calls=0;
 const square=createSquareSandbox({accessToken:'test',locationId:'loc',apiVersion:'2026-01-22',fetcher:async(url,o)=>{
  assert.equal(o.method,'GET');assert.equal(new URL(url).pathname,'/v2/payments/payment');calls++;
  return Response.json({payment:{id:'payment',order_id:'order',location_id:'loc',status:'COMPLETED',amount_money:{amount:6000,currency:'USD'},total_money:{amount:6000,currency:'USD'},refunded_money:{amount:6000,currency:'USD'},updated_at:new Date(stamp).toISOString(),processing_fee:[{type:'INITIAL',effective_at:new Date(stamp).toISOString(),amount_money:{amount:fee,currency:'USD'}}]}});
 }});
 const sync=new FeeSync({coordinator:f.c,square});
 assert.deepEqual(await sync.run({now}),{checked:1,updated:1,unchanged:0,failed:0});
 assert.equal(f.db.prepare('SELECT fee_cents FROM square_fee_snapshots').get().fee_cents,180);
 assert.equal((await sync.run({now:now+1})).checked,0);
 fee=0;stamp+=86400000;assert.equal((await sync.run({now:stamp})).updated,1);
 assert.equal(f.db.prepare('SELECT fee_cents FROM square_fee_snapshots').get().fee_cents,0);assert.equal(calls,2);
 await assert.rejects(square.readHostedProcessingFees('payment',{orderId:'wrong',locationId:'loc',amountCents:6000}));
});

import {createStagingFeeRunner,dispatchScheduledFees} from './staging-fee-sync.mjs';
test('scheduled fee sync is separately gated, bounded and deduplicated',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);f.verify('a','balance',1500,'provider');
 const env={...auditEnv,EXCURSION_SQUARE_FEE_SYNC_ENABLED:'true'};
 let calls=0;const square={async readProcessingFees(){calls++;return {feeCents:50,providerUpdatedMs:now}}};
 const args={env,ctx:{id:DRIVER_LOCK_KEY},coordinator:f.c,square};
 const run=createStagingFeeRunner(args);
 const result=await run(now);assert.equal(result.updated,1);assert.equal(result.checked,1);
 assert.deepEqual(await run(now),result);assert.equal(calls,1);
 assert.deepEqual(await createStagingFeeRunner(args)(now),result);assert.equal(calls,1);
 await assert.rejects(createStagingFeeRunner({...args,ctx:{id:'wrong'}})(now));
 await assert.rejects(createStagingFeeRunner({...args,env:{...env,EXCURSION_SQUARE_FEE_SYNC_ENABLED:'false'}})(now));
 assert.deepEqual(await dispatchScheduledFees({...env,EXCURSION_SQUARE_FEE_SYNC_ENABLED:'false'},now),{status:'disabled'});
});

test('fee outcome survives a subsequent empty batch without inventing missing fees',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);f.verify('a','balance',1500,'provider');
 const service=new FeeSync({coordinator:f.c,square:{async readProcessingFees(){return null}}});
 assert.equal((await service.run({now})).checked,1);
 assert.equal((await service.run({now:now+1})).checked,0);
 assert.deepEqual({...f.db.prepare('SELECT outcome,checked_ms FROM square_fee_check_results').get()},{outcome:'unavailable',checked_ms:now});
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM square_fee_snapshots').get().n,0);
});

import {financialStatusPage} from './staging-financial-status-page.mjs';
test('financial page formats recorded money and unknown net distinctly',async()=>{
 const html=await financialStatusPage({status:'executed',totals:{recordedReceiptsCents:18000,recordedRefundsCents:6000,missingFeeCount:3,verifiedSquarePaymentCount:3,knownFeeCents:0,netAfterFeesCents:null}},{status:'executed'}).text();
 assert.ok(html.includes('Gross recorded receipts</dt><dd>'+String.fromCharCode(36)+'180.00'));
 assert.ok(html.includes('Recorded refunds</dt><dd>'+String.fromCharCode(36)+'60.00'));
 assert.ok(html.includes('Net receipts after fees</dt><dd>—'));
 assert.ok(html.includes('Known processing fees</dt><dd>—'));
});

import {readFeeCheckpoint} from './staging-fee-sync.mjs';
test('owner sees retry eligibility even when latest batch is empty, without triggering provider calls',async t=>{
 const f=fixture(t);f.standard('a');f.prepare('a','balance',1500);f.verify('a','balance',1500,'provider');
 const env={...auditEnv,EXCURSION_SQUARE_FEE_SYNC_ENABLED:'true',EXCURSION_OWNER_EMAIL:'owner@example.test'};
 let calls=0;
 const args={env,ctx:{id:DRIVER_LOCK_KEY},coordinator:f.c,actor:{role:'owner',id:env.EXCURSION_OWNER_EMAIL},square:{async readProcessingFees(){calls++;return null}}};
 const run=createStagingFeeRunner(args);
 await run(now);await run(now+1);
 const result=readFeeCheckpoint(args);
 assert.equal(result.checked,0);assert.equal(result.historyCounts.unavailable,1);
 assert.deepEqual(result.retrySchedule,{tracked:1,nextEligibleMs:now+3600000,backingOff:0});
 assert.equal(calls,1);assert.throws(()=>readFeeCheckpoint({...args,actor:{role:'rider',id:args.actor.id}}));
 const html=await financialStatusPage({status:'executed'},result).text();
 assert.ok(html.includes('Payments tracked for retry</dt><dd>1'));
 assert.ok(html.includes('Earliest next eligible check'));
 assert.ok(!html.includes('owner@example.test'));
});
