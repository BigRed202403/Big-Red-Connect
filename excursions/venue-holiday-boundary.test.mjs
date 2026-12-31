import test from 'node:test';
import assert from 'node:assert/strict';
import {standardRate,standardQuote} from './standard-ride-pricing.mjs';
import {manualStandardQuote} from './manual-standard-pricing.mjs';
import {createManualStandardBookingService} from './manual-standard-booking.mjs';
import {centralServiceDate,venueWeek,approveVenuePayer,venueReceivable} from './venue-billing.mjs';
const fixture={verified:true,origin:'HQ',airport:false,event:false,passengerMiles:10,passengerMinutes:20,pickupDistanceMiles:5,positioningMiles:5,positioningMinutes:10,returnMiles:5,returnMinutes:10,verifiedPoints:{stops:[]}};
const ts=s=>Date.parse(s+'-06:00');
test('Central NYE and New Year holiday boundaries, mileage, travel, stop and equal payment pricing',()=>{
 for(const [local,expected] of [['2026-12-30T23:59:59',10],['2026-12-31T00:00:00',20],['2026-12-31T23:59:59',20],['2027-01-01T00:00:00',20],['2027-01-01T23:59:59',20],['2027-01-02T00:00:00',10]]){
  const scheduledMs=ts(local);assert.equal(standardRate({scheduledMs,airport:false,event:false}).base,expected);
  for(const [mileage,pickup,extra] of [[10,5,0],[15,11,1625],[20,16,3250],[21,16,1350]]){
   const route={...fixture,passengerMiles:mileage,pickupDistanceMiles:pickup};
   for(const paymentMethod of ['cash','card'])assert.equal(standardQuote({scheduledMs,paymentMethod,route}).estimateCents,expected*100+extra);
   for(const stops of [0,1,2,3])assert.equal(manualStandardQuote({scheduledMs,airportOverride:'auto',route:{...route,verifiedPoints:{stops:Array(stops).fill({address:'fixture'})}}}).estimateCents,expected*100+extra+stops*500);
  }
 }
});
test('ASAP manual estimate cache is separated at Central midnight and scheduled date takes precedence',async()=>{
 let now=ts('2026-12-30T23:59:59'),calls=0;const cache=new Map();
 const service=createManualStandardBookingService({clock:()=>now,resolveReviewedRider:async()=>null,coordinator:{beginStandardQuote:async(_,key)=>cache.has(key)?{state:'ready',quote:cache.get(key)}:{state:'new',token:key},completeStandardQuote:async(_,key,token,q)=>{cache.set(key,q);return true}},resolveRoute:async()=>{calls++;return fixture}});
 const actor={role:'owner',id:'fixture'},draft={phone:'',name:'',pickup:'A',dropoff:'B',stops:[],scheduledFor:null,passengers:1,notes:'',airport:'auto',tracking:false,gate:'',luggageCount:0};
 const quote=(d=draft)=>service(actor,{action:'quote',draft:d});
 assert.equal((await quote()).estimateCents,1000);
 assert.equal((await quote({...draft,scheduledFor:new Date(ts('2027-01-01T00:01:00')).toISOString()})).estimateCents,2000);
 now+=1000;assert.equal((await quote()).estimateCents,2000);assert.equal(calls,3);
});
test('actual start across calendar year and Monday close is immutable; week spans year boundary',()=>{
 const actor={role:'owner',id:'fixture'},account={id:'fixture',active:true},fareCents=2000;
 for(const [local,day,period] of [['2026-12-31T23:59:59','2026-12-31','2026-12-28'],['2027-01-01T00:00:00','2027-01-01','2026-12-28'],['2027-01-03T23:59:59','2027-01-03','2026-12-28'],['2027-01-04T00:00:00','2027-01-04','2027-01-04']]){
  const ms=ts(local),id='fixture-'+day,booking={id,status:'REQUESTED',pricing:{estimate:20}};
  const approval=approveVenuePayer({actor,booking,revision:1,account,requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:fareCents,now:ms-1});
  const r=venueReceivable({actor,approval,before:{id,status:'PICKED_UP'},after:{id,status:'COMPLETED',canonical:{id,kind:'standard',status:'completed',payerKind:'venue',paymentStatus:'venue_balance_due',paidCents:0,fareCents,finalFare:{totalCents:fareCents,surchargeCents:0}}},completionRevision:2,serviceStartMs:ms,completedAt:ms+3600000,financialEvidenceClear:true});
  assert.equal(centralServiceDate(ms),day);assert.equal(r.serviceDate,day);assert.equal(r.periodStart,period);
 }
 assert.deepEqual(venueWeek('2027-01-01'),{start:'2026-12-28',end:'2027-01-03',close:'2027-01-04'});
});
