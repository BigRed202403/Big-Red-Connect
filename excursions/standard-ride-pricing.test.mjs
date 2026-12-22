import test from 'node:test';import assert from 'node:assert/strict';
import {standardRate,standardQuote,createStandardQuoteResolver} from './standard-ride-pricing.mjs';
const route={verified:true,origin:'HQ',airport:false,event:false,passengerMiles:10,passengerMinutes:20,pickupDistanceMiles:5,positioningMiles:5,positioningMinutes:10,returnMiles:5,returnMinutes:10};
const scheduledMs=Date.parse('2026-12-19T18:00:00Z');
const q=(r={},paymentMethod='cash')=>standardQuote({scheduledMs,paymentMethod,route:{...route,...r}});
test('standard reservation pricing matches tier and fairness policy',()=>{
 assert.equal(q().estimateCents,1000);
 assert.equal(q({passengerMiles:15,pickupDistanceMiles:11}).estimateCents,2625);
 assert.equal(q({passengerMiles:20,pickupDistanceMiles:16}).estimateCents,4250);
 assert.equal(q({passengerMiles:21,pickupDistanceMiles:16}).estimateCents,2350);
 assert.equal(q({},'card').estimateCents,1000);
 for(const r of [{passengerMiles:7},{passengerMiles:15,pickupDistanceMiles:11},{passengerMiles:21,returnMiles:99},{passengerMinutes:76}])assert.equal(q(r,'card').estimateCents,q(r,'cash').estimateCents);
});
test('OKC local time classifies rush, venue and holidays regardless of server timezone',()=>{
 const rate=(iso,airport=false,event=false)=>standardRate({scheduledMs:Date.parse(iso),airport,event});
 assert.equal(rate('2026-12-21T13:00:00Z').baseType,'rush');
 assert.equal(rate('2026-12-21T15:00:00Z').baseType,'standard');
 assert.equal(rate('2026-12-21T13:00:00Z',true).baseType,'airport');
 assert.equal(rate('2026-12-21T13:00:00Z',true,true).baseType,'event');
 assert.equal(rate('2026-11-26T18:00:00Z').baseType,'holiday');
 assert.equal(rate('2026-12-25T05:59:00Z').baseType,'holiday');
});
test('extended trips preserve exact thresholds and greater deadhead or hourly floor',()=>{
 assert.equal(q({passengerMiles:20,returnMiles:99}).extendedTrip,false);
 const extended=q({passengerMiles:21,passengerMinutes:30,positioningMiles:19,positioningMinutes:30,returnMiles:22,returnMinutes:30});
 assert.equal(extended.extendedTrip,true);assert.equal(extended.estimateCents,6000);
 assert.equal(q({passengerMinutes:76}).extendedTrip,true);
 assert.equal(q({passengerMiles:60,passengerMinutes:75}).extendedTrip,false);
 assert.equal(q({passengerMiles:61}).extendedTrip,true);
});
test('server resolver requires verified HQ route and does not forward rider fare assertions',async()=>{
 let received;const resolve=createStandardQuoteResolver({resolveRoute:async args=>{received=args;return route}});
 const draft={scheduledFor:new Date(scheduledMs).toISOString(),paymentMethod:'cash',estimatedFare:1,pickup:{address:'A'},dropoff:{address:'B'},stops:[],planBy:'pickup'};
 assert.equal((await resolve({draft,owner:'rider-a',now:scheduledMs-1})).estimateCents,1000);
 assert.equal(received.origin,'HQ');assert.equal(received.estimatedFare,undefined);
 assert.throws(()=>q({verified:false}));assert.throws(()=>q({origin:'LIVE_TRACKER'}));
});
