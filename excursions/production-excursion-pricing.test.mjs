import test from 'node:test';import assert from 'node:assert/strict';
import {reviewedExcursionVenues,createProductionExcursionPricing} from './production-excursion-pricing.mjs';
const now=1000,pickupMs=2000,hq={lat:35.318,lng:-97.494};
const venues=reviewedExcursionVenues(JSON.stringify([{id:'yukon',label:'Yukon Christmas in the Park',highDemandWindows:[{fromMs:1500,toMs:3000}]}]));
const draft={pickupMs,itinerary:{pickup:'Example pickup',venueId:'yukon'}};
test('server venue window controls minimum and one budgeted pickup lookup',async()=>{
 let calls=0;
 const price=createProductionExcursionPricing({venues,apiKey:'test',hq,reserveBudget:async v=>{assert.deepEqual(v,{owner:'rider-test',calls:1});return true},request:async(u,o)=>{calls++;assert.equal(JSON.parse(o.body).destination.address,'Example pickup');return Response.json({geocodingResults:{destination:{placeId:'verified'}},routes:[{legs:[{endLocation:{latLng:{latitude:35.5,longitude:-97.494}}}]}]})}});
 const result=await price({draft,actor:{id:'rider-test'},now});assert.deepEqual(result,{highDemand:true,pickupFeeCents:1000,venueLabel:'Yukon Christmas in the Park'});assert.equal(calls,1);
 const custom=await price({draft:{...draft,itinerary:{...draft.itinerary,venueId:'custom'}},actor:{id:'rider-test'},now});assert.equal(custom.highDemand,false);assert.equal(custom.venueLabel,'Custom itinerary');
 await assert.rejects(price({draft:{...draft,itinerary:{...draft.itinerary,venueId:'forged'}},actor:{id:'rider-test'},now}));assert.equal(calls,2);
});
test('no request is made without an approved budget or reviewed destination configuration',async()=>{
 assert.throws(()=>reviewedExcursionVenues('[]'));assert.throws(()=>reviewedExcursionVenues('[{"id":"custom","label":"Custom","highDemandWindows":[]}]'));
 const price=createProductionExcursionPricing({venues,apiKey:'test',hq,reserveBudget:async()=>false,request:()=>assert.fail('unexpected paid lookup')});await assert.rejects(price({draft,actor:{id:'rider-test'},now}));
});

test('seasonal availability is validated and expires before any paid lookup; custom stays available',async()=>{
 const seasonal=reviewedExcursionVenues(JSON.stringify([{id:'holiday',label:'Holiday lights',availabilityWindow:{fromMs:1500,toMs:3000},highDemandWindows:[{fromMs:1500,toMs:3000}]}]));
 assert.deepEqual(seasonal[0].availabilityWindow,{fromMs:1500,toMs:3000});
 assert.throws(()=>reviewedExcursionVenues(JSON.stringify([{...seasonal[0],availabilityWindow:{fromMs:3000,toMs:1500}}])));
 let calls=0;const price=createProductionExcursionPricing({venues:seasonal,apiKey:'test',hq,reserveBudget:async()=>{calls++;return true},request:async()=>Response.json({geocodingResults:{destination:{placeId:'verified'}},routes:[{legs:[{endLocation:{latLng:{latitude:35.318,longitude:-97.494}}}]}]})});
 const query=(pickupMs,venueId='holiday')=>price({draft:{pickupMs,itinerary:{pickup:'Example',venueId}},actor:{id:'rider-test'},now:1000});
 await assert.rejects(query(1499));await assert.rejects(query(3000));assert.equal(calls,0);
 assert.equal((await query(2999)).highDemand,true);assert.equal((await query(3000,'custom')).highDemand,false);assert.equal(calls,2);
});
