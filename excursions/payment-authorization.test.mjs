import test from 'node:test';
import assert from 'node:assert/strict';
import {createIntentResolver} from './payment-authorization.mjs';
const base={booking:{id:'a',status:'awaiting_payment',driverApproved:true,holdExpiresMs:200,paidCents:0},riderId:'r',customerId:'c',cardId:'card',consentId:'consent',bookingReference:'a'};
const make=(context=base,allowed=true)=>createIntentResolver({loadContext:async()=>context,consent:{permits:q=>{assert.equal(q.riderId,'r');assert.equal(q.bookingId,'a');return allowed}},now:()=>100});
test('reservation authorization derives exact amount and stable key from booking',async()=>{
 const resolve=make(),q={bookingId:'a',purpose:'reservation',amountCents:1};
 const a=await resolve(q),b=await resolve(q);assert.equal(a.amountCents,6000);assert.equal(a.authorized,true);assert.equal(a.idempotencyKey,b.idempotencyKey);assert.ok(a.idempotencyKey.length<=45);
});
test('reservation authorization rejects expired, unapproved and paid bookings',async()=>{
 for(const patch of [{holdExpiresMs:100},{driverApproved:false},{paidCents:6000},{status:'cancelled'},{kind:'standard'}])assert.equal(await make({...base,booking:{...base.booking,...patch}})({bookingId:'a',purpose:'reservation'}),null);
 assert.equal(await make(base,false)({bookingId:'a',purpose:'reservation'}),null);
});
test('balance authorization uses final fare and blocks alternate payment methods',async()=>{
 const booking={id:'a',status:'awaiting_balance',paymentMethod:'square',finalFare:{balanceCents:7500}};
 const q={bookingId:'a',purpose:'balance'};
 const result=await make({...base,booking})(q);assert.equal(result.amountCents,7500);
 const reservation=await make()({bookingId:'a',purpose:'reservation'});assert.notEqual(result.idempotencyKey,reservation.idempotencyKey);
 for(const patch of [{paymentMethod:'venmo'},{status:'active'},{finalFare:{balanceCents:0}}])assert.equal(await make({...base,booking:{...booking,...patch}})(q),null);
});
