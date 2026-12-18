import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentQuote,DEFAULT_PAYMENT_POLICY} from './payment-policy.mjs';
test('all ride and payment types preserve authoritative fare without surcharge',()=>{
 for(const rideKind of ['standard','excursion'])for(const method of ['square','cash','cash_app','venmo'])for(const fundingType of ['credit','debit','prepaid','unknown']){
  assert.deepEqual(paymentQuote({rideKind,fareCents:1000,method,fundingType}),{fareCents:1000,surchargeCents:0,totalCents:1000});
 }
});
test('obsolete configuration and eligibility flags cannot enable surcharges',()=>{
 assert.equal(DEFAULT_PAYMENT_POLICY.standardSurchargeEnabled,false);
 assert.equal(paymentQuote({rideKind:'standard',fareCents:1000,method:'square',fundingType:'credit',policy:{standardSurchargeEnabled:true,standardRateBps:200},eligibility:{providerSupported:true,fundingVerified:true,disclosureReady:true,rulesVerified:true,legalCapBps:200,networkCapBps:300,actualCostCapCents:59}}).totalCents,1000);
});
test('invalid fares and ride classifications are rejected',()=>{
 for(const fareCents of [-1,1.5,NaN,Infinity,'1000'])assert.throws(()=>paymentQuote({rideKind:'standard',fareCents}));
 assert.throws(()=>paymentQuote({rideKind:'other',fareCents:1000}));
});
