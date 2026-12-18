import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveSettlementReceipt} from './settlement-receipt-resolver.mjs';
import {resolveReceiptThroughCoordinator} from './driver-settlement.mjs';
const actor={id:'driver',role:'driver',csrfVerified:true,confirmedReceived:true};
const base={id:'a',kind:'standard',status:'completed',paymentStatus:'awaiting_payment',paidCents:0,fareCents:1500,finalFare:{totalCents:1500,surchargeCents:0},paymentMethod:'cash'};
function args({booking=base,balance=null,reservation=null,...overrides}={}){
 return {sql:{exec(_,id){assert.equal(id,'a');return {toArray:()=>[{revision:4,record:JSON.stringify(booking)}]}}},intents:{get(id,purpose){assert.equal(id,'a');return purpose==='balance'?balance:reservation}},bookingId:'a',expectedRevision:4,action:'record_received',actor,...overrides};
}
test('manual tender requires explicit confirmation and authoritative fare',async()=>{
 const a=args(),r=await resolveSettlementReceipt(a);
 assert.equal(r.amountCents,1500);assert.equal(r.method,'cash');assert.equal(r.rideKind,'standard');assert.equal(r.verified,true);
 assert.equal((await resolveSettlementReceipt(a)).reference,r.reference);
 for(const overrides of [{expectedRevision:3},{actor:{...actor,confirmedReceived:false}},{actor:{...actor,csrfVerified:false}},{actor:{...actor,role:'rider'}},{balance:{state:'submitted'}},{booking:{...base,fareCents:1000}}])assert.equal(await resolveSettlementReceipt(args(overrides)),null);
});
test('Square receipt requires exact verified balance intent and never charges',async()=>{
 const booking={...base,paymentMethod:'square'},balance={state:'verified',reference:'provider-ref',intent:{bookingId:'a',purpose:'balance',amountCents:1500}};
 const a={booking,balance,action:'verify_square'};
 assert.equal((await resolveSettlementReceipt(args(a))).reference,'provider-ref');
 for(const b of [null,{...balance,state:'submitted'},{...balance,intent:{...balance.intent,amountCents:1499}},{...balance,intent:{...balance.intent,bookingId:'other'}}])assert.equal(await resolveSettlementReceipt(args({...a,balance:b})),null);
 assert.equal(await resolveSettlementReceipt(args({...a,action:'record_received'})),null);
});
test('excursion receipt uses remaining balance and disallows cash',async()=>{
 const booking={id:'a',status:'awaiting_balance',paidCents:6000,finalFare:{totalCents:9000,balanceCents:3000},paymentMethod:'venmo'};
 const r=await resolveSettlementReceipt(args({booking}));assert.equal(r.amountCents,3000);assert.equal(r.rideKind,'excursion');
 assert.equal(await resolveSettlementReceipt(args({booking:{...booking,paymentMethod:'cash'}})),null);
 assert.equal(await resolveSettlementReceipt(args({booking:{...booking,paidCents:5000}})),null);
});
test('private receipt adapter forwards only trusted actor fields and confirmation',async()=>{
 const env={RESERVATION_LOCK:{getByName(name){assert.equal(name,'BIG_RED');return {async fetch(r){assert.equal(r.url,'https://coordinator.internal/settlement-receipt');assert.deepEqual(await r.json(),{bookingId:'a',action:'record_received',expectedRevision:4,actor:{id:'driver',role:'driver',csrfVerified:true,confirmedReceived:true}});return Response.json({verified:true})}}}}};
 assert.deepEqual(await resolveReceiptThroughCoordinator({actor:{...actor,secret:'not forwarded'},id:'a',action:'record_received',expectedRevision:4,confirmedReceived:true,env}),{verified:true});
});
