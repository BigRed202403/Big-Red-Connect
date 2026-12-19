import test from 'node:test';
import assert from 'node:assert/strict';
import {excursionView,createBookingViewGateway} from './booking-view.mjs';
const pickupMs=6000000;
const booking={id:'a',status:'active',pickupMs,durationMinutes:120,minimum:60,passengers:4,paidCents:6000,pickupFeeCents:0,startMs:pickupMs,itinerary:{type:'private',pickup:'A',dropoff:'B',description:'Tour',privateNote:'hidden'},reservationReference:'private-payment',driverApproved:true};
test('view exposes estimated and accrued fare without internal references',()=>{
 const v=excursionView(booking,3,pickupMs+75*60000);
 assert.equal(v.estimate.totalCents,12000);assert.equal(v.accrued.totalCents,7500);assert.equal(v.accrued.balanceCents,1500);
 assert.equal(v.elapsedMs,4500000);assert.equal(v.reservationReference,undefined);assert.equal(v.itinerary.privateNote,undefined);
});
test('completed view freezes elapsed time and exposes only receipt fields',()=>{
 const v=excursionView({...booking,status:'completed',endMs:pickupMs+3600000,finalFare:{billableMinutes:60,hourlyFareCents:6000,totalCents:6000,paidCents:6000,balanceCents:0,overpaymentCents:0,secret:'hidden'}},4,pickupMs+9000000);
 assert.equal(v.elapsedMs,3600000);assert.equal(v.receipt.balanceCents,0);assert.equal(v.receipt.secret,undefined);assert.equal(v.accrued,null);
});
const req=()=>new Request('https://isolated.invalid/internal/excursions/view?id=a');
test('view gateway requires authenticated identity and booking authorization',async()=>{
 let reads=0;
 const readBooking=async()=>{reads++;return {booking,revision:3}};
 for(const [actor,allowed,status] of [[null,true,401],[{id:'r',role:'rider'},false,404],[{id:'r',role:'rider'},true,200]]){
  const gateway=createBookingViewGateway({authenticate:async()=>actor,authorize:async()=>allowed,readBooking});
  const response=await gateway(req(),{});assert.equal(response.status,status);assert.equal(response.headers.get('Cache-Control'),'no-store');
 }
 assert.equal(reads,1);
});
test('view rejects mismatched booking and standard ride records',async()=>{
 for(const record of [{...booking,id:'b'},{...booking,kind:'standard'}]){
  const gateway=createBookingViewGateway({authenticate:async()=>({id:'d',role:'driver'}),authorize:async()=>true,readBooking:async()=>({booking:record,revision:3})});
  assert.equal((await gateway(req(),{})).status,404);
 }
});

test('authenticated view exposes recorded driver arrival but not internal operator identity',()=>{
 const v=excursionView({...booking,driverPresentMs:pickupMs-60000,operatorId:'private'},3,pickupMs);
 assert.equal(v.driverPresentMs,pickupMs-60000);assert.equal(v.operatorId,undefined);
});
