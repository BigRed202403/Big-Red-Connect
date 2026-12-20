import test from 'node:test';import assert from 'node:assert/strict';import {excursionPickupFee,createExcursionPricing} from './excursion-pricing-adapter.mjs';
test('approved hourly pickup travel fee has exact thresholds and no itinerary mileage waiver',()=>{
 for(const [d,cents] of [[0,0],[10,0],[10.01,1000],[15,1000],[15.01,2000]]){
  assert.equal(excursionPickupFee({pickupDistanceMiles:d}),cents);
  assert.equal(excursionPickupFee({mode:'pickup_only',pickupDistanceMiles:d,plannedMiles:100}),cents);
 }
 assert.throws(()=>excursionPickupFee({mode:'route_waiver',pickupDistanceMiles:16,plannedMiles:100}));
 assert.throws(()=>excursionPickupFee({pickupDistanceMiles:-1}));
 assert.throws(()=>excursionPickupFee({pickupDistanceMiles:NaN}));
 assert.throws(()=>createExcursionPricing({mode:'route_waiver',resolveRoute:async()=>({verified:true,pickupDistanceMiles:16,venueIds:[]}),highDemandWindows:[]}));
});
test('high demand is resolved independently of rider assertions and only within configured windows',async()=>{
 const p=createExcursionPricing({mode:'pickup_only',resolveRoute:async()=>({verified:true,pickupDistanceMiles:16,venueIds:['yukon']}),highDemandWindows:[{venueId:'yukon',fromMs:100,toMs:200}]});
 assert.deepEqual(await p({draft:{pickupMs:150,highDemand:false},now:1}),{highDemand:true,pickupFeeCents:2000});
 assert.deepEqual(await p({draft:{pickupMs:200,highDemand:true},now:1}),{highDemand:false,pickupFeeCents:2000});
});
test('approved policy ignores rider mileage and requires verified server pickup facts',async()=>{
 const p=createExcursionPricing({resolveRoute:async()=>({verified:true,pickupDistanceMiles:16,plannedMiles:100,venueIds:[]}),highDemandWindows:[]});
 assert.deepEqual(await p({draft:{pickupMs:150,pickupDistanceMiles:0,plannedMiles:0},now:1}),{highDemand:false,pickupFeeCents:2000});
 const unverified=createExcursionPricing({resolveRoute:async()=>({verified:false,pickupDistanceMiles:0,venueIds:[]}),highDemandWindows:[]});
 await assert.rejects(unverified({draft:{pickupMs:150},now:1}));
});
