import test from 'node:test';
import assert from 'node:assert/strict';
import {requestExcursion,approve,confirm,expire,start,runningFare,finish,settle,cancel} from './lifecycle.mjs';
const m=60000, pickup=1000*m;
const request=()=>requestExcursion({id:'test',pickupMs:pickup,durationMinutes:120,highDemand:true,passengers:4,itinerary:{type:'neighborhood',pickup:'test pickup',dropoff:'test dropoff',description:'test tour'}});
const hold=()=>approve(request(),{nowMs:pickup-120*m,repositionMinutes:30,bufferMinutes:30,dispatchClear:true});
const payment={reference:'test-reservation',amountCents:6000,verified:true,method:'square',cardAuthorization:true};
const confirmed=()=>confirm(hold(),{nowMs:pickup-90*m,dispatchClear:true,payment});
test('full lifecycle, late driver, early completion and settlement',()=>{
  const active=start(confirmed(),{driverPresentMs:pickup+5*m,nowMs:pickup+5*m});
  assert.equal(active.startMs,pickup+5*m);
  assert.equal(runningFare(active,pickup+65*m).totalCents,12000);
  const ended=finish(active,pickup+65*m);
  assert.equal(ended.status,'awaiting_balance');
  assert.equal(ended.finalFare.balanceCents,6000);
  assert.throws(()=>settle(ended,{amountCents:6000,reference:'test-reservation',verified:true}));
  assert.equal(settle(ended,{amountCents:6000,reference:'test-final',verified:true}).status,'completed');
});
test('hold expiration, conflicts and unverified payment',()=>{
  const h=hold();
  assert.throws(()=>confirm(h,{nowMs:h.holdExpiresMs,dispatchClear:true,payment}));
  assert.throws(()=>confirm(h,{nowMs:h.holdExpiresMs-1,dispatchClear:false,payment}));
  assert.throws(()=>confirm(h,{nowMs:h.holdExpiresMs-1,dispatchClear:true,payment:{...payment,verified:false}}));
  assert.equal(expire(h,h.holdExpiresMs).status,'expired');
});
test('no-show cannot be classified before 15 minutes of driver presence',()=>{
  const r=confirmed();
  assert.throws(()=>cancel(r,{reason:'no_show',nowMs:pickup+19*m,driverPresentMs:pickup+5*m}));
  assert.equal(cancel(r,{reason:'no_show',nowMs:pickup+20*m,driverPresentMs:pickup+5*m}).refundDueCents,0);
  assert.equal(cancel(r,{reason:'driver',nowMs:pickup-1}).refundDueCents,6000);
});
