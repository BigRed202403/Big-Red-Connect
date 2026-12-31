import test from 'node:test';import assert from 'node:assert/strict';
import {venueBillingWeek,planVenueInvoice} from './venue-billing-plan.mjs';
const stamp=s=>Date.parse(s);
const weekStart='2026-12-28',venueId='synthetic-venue';
const ride={id:'ride-1',venueId,status:'COMPLETED',ownerConfirmed:true,billingPayer:'VENUE',billingState:'UNBILLED',fareCents:1750,completedAt:stamp('2026-12-28T06:00:00Z')};
test('Central time week boundaries, including DST and year crossover',()=>{
 assert.deepEqual(venueBillingWeek(stamp('2026-12-28T05:59:59Z')),{start:'2026-12-21',end:'2026-12-27'});
 assert.deepEqual(venueBillingWeek(ride.completedAt),{start:weekStart,end:'2027-01-03'});
 assert.deepEqual(venueBillingWeek(stamp('2027-03-15T04:59:59Z')),{start:'2027-03-08',end:'2027-03-14'});
 assert.deepEqual(venueBillingWeek(stamp('2027-03-15T05:00:00Z')),{start:'2027-03-15',end:'2027-03-21'});
});
test('stable weekly draft identity and one exact cent line per ride, no personal details',async()=>{
 const other={...ride,id:'ride-2',fareCents:2250,phone:'not exported'};
 const a=await planVenueInvoice({venueId,weekStart,rides:[other,ride]});
 const b=await planVenueInvoice({venueId,weekStart,rides:[ride,other]});
 assert.deepEqual(a,b);assert.equal(a.totalCents,4000);assert.deepEqual(a.lines,[{rideId:'ride-1',amountCents:1750,currency:'USD'},{rideId:'ride-2',amountCents:2250,currency:'USD'}]);
 assert.equal((await planVenueInvoice({venueId,weekStart,rides:[ride]})).draftKey,a.draftKey);
 assert.equal(a.draftKey.length,40);
});
test('fail closed for wrong venue, status, confirmation, payer, prior billing, date, amount or duplicate',async()=>{
 for(const change of [{venueId:'wrong'},{status:'CANCELLED'},{ownerConfirmed:false},{billingPayer:'RIDER'},{billingState:'BILLED'},{completedAt:stamp('2026-12-28T05:59:59Z')},{fareCents:0},{fareCents:1.5}]){
  await assert.rejects(planVenueInvoice({venueId,weekStart,rides:[{...ride,...change}]}),/Ineligible/);
 }
 await assert.rejects(planVenueInvoice({venueId,weekStart,rides:[ride,ride]}),/duplicate/);
 await assert.rejects(planVenueInvoice({venueId,weekStart:'2026-12-29',rides:[ride]}),/week/);
});
