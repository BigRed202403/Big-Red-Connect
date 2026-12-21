import test from 'node:test';import assert from 'node:assert/strict';
import {sharedLedgerEnabled,sharedLedgerOwnerAuthorized} from './shared-payment-production-gate.mjs';
import {createLiveSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {createLiveRefundAdapter} from './production-refunds.mjs';
const gates='ADMIN_ENABLED SHARED_DISPATCH_READY STANDARD_BOOKINGS_READY LEGACY_BOOKINGS_FENCED TRANSACTIONAL_PROFILE_READY LEGACY_PROFILE_FENCED GENERAL_REQUEST_ENABLED OWNER_REVIEW_READY OPERATIONAL_TIMING_ENABLED LIVE_PAYMENT_ENABLED LIVE_PAYMENTS_READY STANDARD_MANUAL_READY MANUAL_OWNER_ENABLED MANUAL_OWNER_READY SHARED_LEDGER_ENABLED SHARED_LEDGER_READY LIVE_REFUNDS_ENABLED STANDARD_SETTLEMENT_ENABLED STANDARD_SETTLEMENT_READY STANDARD_HOSTED_PAYMENT_ENABLED'.split(' ').map(k=>'EXCURSION_'+k);
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_OWNER_EMAIL:'owner@example.test',...Object.fromEntries(gates.map(k=>[k,'true'])),SQUARE_LIVE_ACCESS_TOKEN:'test-token',SQUARE_LIVE_LOCATION_ID:'loc',SQUARE_LIVE_API_VERSION:'2026-01-01'};
test('production shared ledger requires all existing and new gates and exact owner identity',()=>{
 assert.equal(sharedLedgerEnabled(env),true);assert.equal(sharedLedgerOwnerAuthorized(env,{role:'owner',id:env.EXCURSION_OWNER_EMAIL}),true);assert.equal(sharedLedgerOwnerAuthorized(env,{role:'owner',id:'other@example.test'}),false);assert.equal(sharedLedgerOwnerAuthorized(env,{role:'rider',id:env.EXCURSION_OWNER_EMAIL}),false);
 for(const k of gates)assert.equal(sharedLedgerEnabled({...env,[k]:'false'}),false,k);
 assert.throws(()=>createLiveSquareHostedCheckout({env:{...env,EXCURSION_SHARED_LEDGER_READY:'false'},shared:true}));
 assert.doesNotThrow(()=>createLiveSquareHostedCheckout({env:{...env,EXCURSION_SHARED_LEDGER_READY:'false'}}));
 assert.doesNotThrow(()=>createLiveSquareHostedCheckout({env,shared:true,purpose:'reservation',rideKind:'standard'}));
});
test('shared refund verification uses the configured live Square service for exact partial amount; legacy remains fixed',async()=>{
 const calls=[];const fetcher=async(url,init)=>{calls.push([url,init.method]);return Response.json({refund:{id:'refund',payment_id:'payment',location_id:'loc',amount_money:{amount:1500,currency:'USD'},status:'COMPLETED'}})};
 const adapter=createLiveRefundAdapter({env,fetcher});assert.equal((await adapter.readSharedRefund('refund',{paymentId:'payment',amountCents:1500})).verified,true);assert.deepEqual(calls,[['https://connect.squareup.com/v2/refunds/refund','GET']]);
 await assert.rejects(adapter.readRefund('refund',{paymentId:'payment',amountCents:1500}));
 await assert.rejects(adapter.readSharedRefund('refund',{paymentId:'different',amountCents:1500}));
 await assert.rejects(createLiveRefundAdapter({env:{...env,EXCURSION_SHARED_LEDGER_READY:'false'},fetcher}).readSharedRefund('refund',{paymentId:'payment',amountCents:1500}));
});
