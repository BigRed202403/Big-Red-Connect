import test from 'node:test';import assert from 'node:assert/strict';import {excursionPickupFee,createExcursionPricing} from './excursion-pricing-adapter.mjs';
test('travel fairness preserves existing thresholds and explicit waiver choice',()=>{
 for(const [d,cents] of [[10,0],[10.01,1000],[15,1000],[15.01,2000]]){
  assert.equal(excursionPickupFee({mode:'pickup_only',pickupDistanceMiles:d}),cents);
  assert.equal(excursionPickupFee({mode:'route_waiver',pickupDistanceMiles:d,plannedMiles:20}),cents);
  assert.equal(excursionPickupFee({mode:'route_waiver',pickupDistanceMiles:d,plannedMiles:20.01}),0);
 }
 assert.throws(()=>excursionPickupFee({pickupDistanceMiles:15}));assert.throws(()=>excursionPickupFee({mode:'route_waiver',pickupDistanceMiles:15}));
});
test('high demand is resolved independently of rider assertions and only within configured windows',async()=>{
 const p=createExcursionPricing({mode:'pickup_only',resolveRoute:async()=>({verified:true,pickupDistanceMiles:16,venueIds:['yukon']}),highDemandWindows:[{venueId:'yukon',fromMs:100,toMs:200}]});
 assert.deepEqual(await p({draft:{pickupMs:150,highDemand:false},now:1}),{highDemand:true,pickupFeeCents:2000});
 assert.deepEqual(await p({draft:{pickupMs:200,highDemand:true},now:1}),{highDemand:false,pickupFeeCents:2000});
});
