import test from 'node:test';
import assert from 'node:assert/strict';
import {POLICY,quote,minimumMinutes,billingStart,elapsed,reservationRefund,confirmationEligible,protectedWindow,overlaps} from './domain.mjs';
const minute=60000;
test('public feature is disabled',()=>assert.equal(POLICY.publicEnabled,false));
test('standard and high demand minimums',()=>{
  assert.equal(minimumMinutes(),60); assert.equal(minimumMinutes(true),120);
  for(const [m,c] of [[0,6000],[45,6000],[60,6000],[61,7500],[75,7500],[90,9000],[120,12000],[121,13500],[180,18000]]) assert.equal(quote({elapsedMs:m*minute}).totalCents,c);
  assert.equal(quote({elapsedMs:60*minute,minimum:120}).totalCents,12000);
  assert.equal(quote({elapsedMs:60*minute+1}).totalCents,7500);
});
test('reservation credit and pickup fee are not mileage charges',()=>{
  assert.deepEqual(quote({elapsedMs:120*minute,pickupFeeCents:1000,paidCents:6000}),{billableMinutes:120,hourlyFareCents:12000,totalCents:13000,paidCents:6000,balanceCents:7000,overpaymentCents:0});
  assert.equal(quote({elapsedMs:0,paidCents:8000}).overpaymentCents,2000);
  assert.throws(()=>quote({elapsedMs:-1}));
});
test('billing begins at later of scheduled pickup and driver presence',()=>{
  assert.equal(billingStart(1000,500),1000); assert.equal(billingStart(1000,2000),2000);
  assert.equal(elapsed(1000,2000),1000); assert.throws(()=>elapsed(2000,1000));
});
test('cancellation boundary and no show',()=>{
  const scheduledMs=48*60*minute;
  const base={scheduledMs,paidCents:6000,reason:'rider'};
  assert.equal(reservationRefund({...base,cancelledMs:24*60*minute}),6000);
  assert.equal(reservationRefund({...base,cancelledMs:24*60*minute+1}),0);
  assert.equal(reservationRefund({...base,reason:'driver'}),6000);
  assert.equal(reservationRefund({...base,reason:'no_show'}),0);
});
test('confirmation requires all gates and unexpired hold',()=>{
  const b={driverApproved:true,dispatchClear:true,holdExpiresMs:1000,nowMs:999,reservationPaidCents:6000,paymentVerified:true,method:'square',cardAuthorization:true};
  assert.equal(confirmationEligible(b),true);
  for(const patch of [{driverApproved:false},{dispatchClear:false},{paymentVerified:false},{reservationPaidCents:0},{nowMs:1000},{cardAuthorization:false},{method:'cash'}]) assert.equal(confirmationEligible({...b,...patch}),false);
  for(const method of ['cashapp','venmo']) {
    assert.equal(confirmationEligible({...b,method}),false);
    assert.equal(confirmationEligible({...b,method,establishedCustomer:true,alternateApproved:true}),false);
    assert.equal(confirmationEligible({...b,method,establishedCustomer:true,goodPaymentStanding:true,alternateApproved:true,paymentVerified:false}),false);
    assert.equal(confirmationEligible({...b,method,establishedCustomer:true,goodPaymentStanding:true,alternateApproved:true}),true);
  }
});
test('protected interval includes repositioning and buffer',()=>{
  const w=protectedWindow({pickupMs:60*minute,durationMinutes:120,repositionMinutes:30,bufferMinutes:30});
  assert.deepEqual(w,{startMs:30*minute,endMs:210*minute});
  assert.equal(overlaps(w,{startMs:29*minute,endMs:31*minute}),true);
  assert.equal(overlaps(w,{startMs:209*minute,endMs:211*minute}),true);
  assert.equal(overlaps(w,{startMs:210*minute,endMs:211*minute}),false);
});
