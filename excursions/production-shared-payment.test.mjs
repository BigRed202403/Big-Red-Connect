import test from 'node:test';import assert from 'node:assert/strict';
import {createProductionSharedPaymentHost,SHARED_PAYMENT_PATH,validSharedPaymentCommand,runOwnedSharedCheckout} from './production-shared-payment.mjs';
const gates='ADMIN_ENABLED SHARED_DISPATCH_READY STANDARD_BOOKINGS_READY LEGACY_BOOKINGS_FENCED TRANSACTIONAL_PROFILE_READY LEGACY_PROFILE_FENCED GENERAL_REQUEST_ENABLED OWNER_REVIEW_READY OPERATIONAL_TIMING_ENABLED LIVE_PAYMENT_ENABLED LIVE_PAYMENTS_READY STANDARD_MANUAL_READY MANUAL_OWNER_ENABLED MANUAL_OWNER_READY SHARED_LEDGER_ENABLED SHARED_LEDGER_READY LIVE_REFUNDS_ENABLED STANDARD_SETTLEMENT_ENABLED STANDARD_SETTLEMENT_READY STANDARD_HOSTED_PAYMENT_ENABLED'.split(' ').map(k=>'EXCURSION_'+k);
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_OWNER_EMAIL:'owner@example.test',...Object.fromEntries(gates.map(k=>[k,'true']))},origin='https://example.test';
const owner={role:'owner',id:env.EXCURSION_OWNER_EMAIL};
const request=(b,headers={})=>new Request(origin+SHARED_PAYMENT_PATH,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(b)});
test('shared payment owner route rejects cross origin, gate off, untrusted owner and fabricated provider evidence',async()=>{
 const b={action:'read',bookingId:'booking'},calls=[];
 const host=createProductionSharedPaymentHost({origin,authenticate:async()=>owner,dispatch:async(a,v)=>{calls.push([a,v]);return {payment:{bookingId:v.bookingId}}}});
 assert.equal((await host(request(b),{...env,EXCURSION_SHARED_LEDGER_READY:'false'})).status,404);
 assert.equal((await host(request(b,{Origin:'https://outside.test'}),env)).status,403);
 assert.equal((await host(request({...b,verified:true}),env)).status,400);
 const deny=createProductionSharedPaymentHost({origin,authenticate:async()=>({role:'owner',id:'other@example.test'}),dispatch:()=>assert.fail()});
 assert.equal((await deny(request(b),env)).status,401);
 assert.equal(calls.length,0);
 assert.equal((await host(request(b),env)).status,200);assert.deepEqual(calls,[[owner,b]]);
});
test('manual tender requires acknowledgment and Square attempt preserves only trusted command fields',()=>{
 const b={action:'manual',bookingId:'b',commandId:'c',expectedRevision:2,purpose:'reservation',method:'cash',reference:'receipt',amountCents:3000,confirmedReceived:true,alternateApproved:false,establishedCustomer:false,goodPaymentStanding:false};
 assert.equal(validSharedPaymentCommand(b),true);
 assert.equal(validSharedPaymentCommand({...b,confirmedReceived:false}),false);
 const square={action:'square_begin',bookingId:'b',attemptId:'a',expectedRevision:2,purpose:'reservation',amountCents:3000};
 assert.equal(validSharedPaymentCommand(square),true);assert.equal(validSharedPaymentCommand({...square,providerReference:'fake'}),false);
});

test('Rider Hub shared checkout preserves legacy routing and rejects unrelated riders before provider IO',async()=>{
 const rider={role:'rider',id:'rider-one'},args={env,actor:rider,bookingId:'booking',kind:'standard',action:'open'};
 const noIO=()=>assert.fail('unexpected payment IO');
 assert.equal(await runOwnedSharedCheckout({...args,env:{...env,EXCURSION_SHARED_LEDGER_READY:'false'},coordinator:{readOwnedContext:noIO}}),null);
 assert.deepEqual(await runOwnedSharedCheckout({...args,coordinator:{readOwnedContext:()=>null,readSharedRiderPayment:noIO}}),{status:'unavailable'});
 assert.equal(await runOwnedSharedCheckout({...args,coordinator:{readOwnedContext:()=>({booking:{kind:'standard'}}),readSharedRiderPayment:()=>null,scheduleNotices:noIO}}),null);
});
test('Rider Hub verification of an already paid shared booking cannot start another checkout',async()=>{
 const rider={role:'rider',id:'rider-one'},c={readOwnedContext:()=>({booking:{kind:'standard'}}),readSharedRiderPayment:()=>({status:'paid',balanceDueCents:0,reservationDueCents:0}),sql:{exec:()=>({toArray:()=>[]})},beginSharedSquareCheckout:()=>assert.fail('unexpected checkout')};
 assert.deepEqual(await runOwnedSharedCheckout({env,coordinator:c,actor:rider,bookingId:'booking',kind:'standard',action:'verify'}),{status:'paid_in_full'});
});

test('Square refund initiation requires explicit owner confirmation and accepts no browser amount or provider ID',()=>{
 const b={action:'square_refund_submit',bookingId:'booking',commandId:'refund',expectedRevision:4,paymentReference:'payment',confirmed:true};
 assert.equal(validSharedPaymentCommand(b),true);assert.equal(validSharedPaymentCommand({...b,confirmed:false}),false);
 assert.equal(validSharedPaymentCommand({...b,amountCents:1}),false);
});

test('alternate approval commands accept no provider or receipt evidence and require explicit reconciliation',()=>{
 const b={action:'alternate_approve',bookingId:'b',commandId:'alt',expectedRevision:2,purpose:'reservation',method:'venmo',amountCents:6000,establishedCustomer:true,goodPaymentStanding:true};
 assert.equal(validSharedPaymentCommand(b),true);assert.equal(validSharedPaymentCommand({...b,url:'https://example.test'}),false);assert.equal(validSharedPaymentCommand({...b,confirmedReceived:true}),false);
 const clear={action:'alternate_no_transfer',bookingId:'b',commandId:'clear',expectedRevision:3,confirmedNoTransfer:true};
 assert.equal(validSharedPaymentCommand(clear),true);assert.equal(validSharedPaymentCommand({...clear,confirmedNoTransfer:false}),false);
});
test('rider cannot start or verify Square while alternate transfer is outstanding',async()=>{
 const rider={role:'rider',id:'rider-one'},args={env,actor:rider,bookingId:'booking',kind:'standard'};
 const c={readOwnedContext:()=>({booking:{kind:'standard'}}),readSharedRiderPayment:()=>({alternatePayment:{state:'review_required'}}),beginSharedSquareCheckout:()=>assert.fail('unexpected checkout')};
 for(const action of ['open','verify'])assert.deepEqual(await runOwnedSharedCheckout({...args,coordinator:c,action}),{status:'review_required'});
});
