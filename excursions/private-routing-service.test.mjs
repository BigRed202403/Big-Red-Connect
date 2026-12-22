import test from 'node:test';import assert from 'node:assert/strict';
import {computePrivateRoute,createPrivateRouteTransport,privateRoutingConfigured} from './private-routing-service.mjs';
import {createGoogleStandardRouteResolver} from './google-standard-route.mjs';
import {createProductionExcursionPricing} from './production-excursion-pricing.mjs';
const env={BRC_PRIVATE_ROUTING_ENABLED:'true',GOOGLE_MAPS_SERVER_KEY:'synthetic-secret'};
const point=(latitude,longitude)=>({latLng:{latitude,longitude}});
const address={address:'Example pickup'},location={location:point(35,-97)};
test('private routing has an explicit deny-default gate, fixed provider URL and field masks',async()=>{
 const no=()=>assert.fail('unexpected provider call');
 await assert.rejects(computePrivateRoute({},'excursion',{origin:location,destination:address},no));
 for(const [kind,input] of [['arbitrary',{origin:location,destination:address}],['excursion',{origin:location,destination:address,url:'https://evil.test'}],['standard',{origin:address,destination:location}],['excursion',{origin:location,destination:address,intermediates:[address]}]])await assert.rejects(computePrivateRoute(env,kind,input,no));
 assert.equal(privateRoutingConfigured(env),true);
 const r=await computePrivateRoute(env,'excursion',{origin:location,destination:address},async(url,o)=>{
  assert.equal(url,'https://routes.googleapis.com/directions/v2:computeRoutes');assert.equal(o.redirect,'manual');assert.equal(o.headers['X-Goog-Api-Key'],'synthetic-secret');
  assert.equal(o.headers['X-Goog-FieldMask'],'routes.duration,routes.legs.endLocation,geocodingResults.destination');return Response.json({routes:[{}]})
 });assert.deepEqual(r,{routes:[{}]});
});
test('private standard routing preserves three-call budget and geocoding verification without candidate key',async()=>{
 const calls=[],budget=[];
 const service={computeRoute:async(kind,input)=>{calls.push({kind,input});if(kind==='passenger')return {routes:[{distanceMeters:16093.4,duration:'1200s',legs:[{startLocation:point(35.1,-97),endLocation:point(35.2,-97)}]}],geocodingResults:{origin:{placeId:'p',type:['street_address']},destination:{placeId:'event',type:['street_address']}}};return {routes:[{distanceMeters:8046.7,duration:'600s',legs:[{}]}]}}};
 const resolve=createGoogleStandardRouteResolver({routeTransport:createPrivateRouteTransport(service),hq:{lat:35,lng:-97},eventPlaceIds:['event'],reserveBudget:async v=>{budget.push(v);return true}});
 const result=await resolve({pickup:address,dropoff:{address:'Example dropoff'},stops:[],owner:'rider',origin:'HQ'});
 assert.equal(result.verified,true);assert.equal(result.event,true);assert.equal(result.passengerMiles,10);assert.deepEqual(budget,[{owner:'rider',calls:3}]);assert.deepEqual(calls.map(c=>c.kind),['passenger','standard','standard']);assert.doesNotMatch(JSON.stringify(calls),/synthetic-secret/);
});
test('excursion private transport preserves one-call budget, verified venue and fee',async()=>{
 let calls=0;
 const service={computeRoute:async(kind,input)=>{calls++;assert.equal(kind,'excursion');assert.deepEqual(input.destination,address);return {geocodingResults:{destination:{placeId:'verified'}},routes:[{legs:[{endLocation:point(35.2,-97)}]}]}}};
 const price=createProductionExcursionPricing({venues:[{id:'v',label:'Venue',highDemandWindows:[{fromMs:100,toMs:300}]}],hq:{lat:35,lng:-97},routeTransport:createPrivateRouteTransport(service),reserveBudget:async v=>v.calls===1});
 assert.deepEqual(await price({draft:{pickupMs:200,itinerary:{pickup:address.address,venueId:'v'}},actor:{id:'rider'},now:1}),{highDemand:true,pickupFeeCents:1000,venueLabel:'Venue'});assert.equal(calls,1);
 const denied=createProductionExcursionPricing({venues:[{id:'v',label:'Venue',highDemandWindows:[]}],hq:{lat:35,lng:-97},routeTransport:createPrivateRouteTransport(service),reserveBudget:async()=>false});
 await assert.rejects(denied({draft:{pickupMs:200,itinerary:{pickup:address.address,venueId:'v'}},actor:{id:'rider'},now:1}));assert.equal(calls,1);
});
test('missing binding never falls back to a public provider',async()=>{assert.throws(()=>createPrivateRouteTransport(undefined));await assert.rejects(createPrivateRouteTransport({computeRoute:async()=>{throw Error('secret details')}})('excursion',{origin:location,destination:address}),/^Error: Routing unavailable$/);});

test('private provider rejects redirects without following credential-bearing requests',async()=>{let calls=0;await assert.rejects(computePrivateRoute(env,'excursion',{origin:location,destination:address},async(u,o)=>{calls++;assert.equal(o.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://other.example'}})}));assert.equal(calls,1)});
