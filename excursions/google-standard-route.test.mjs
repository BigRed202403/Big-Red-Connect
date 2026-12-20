import test from 'node:test';import assert from 'node:assert/strict';import {createGoogleStandardRouteResolver} from './google-standard-route.mjs';
const hq={lat:35,lng:-97},point=(latitude,longitude)=>({latLng:{latitude,longitude}});
const pickup={address:'Pickup A',lat:0,lng:0,gate:'private-code'},dropoff={address:'Dropoff B',name:'ignore',lat:1,lng:1};
const geocode=(placeId,type=['street_address'])=>({placeId,type,geocoderStatus:{code:0}});
function fixture({allowed=true,partial=false}={}){
 const calls=[],budgets=[];
 const request=async(u,o)=>{const b=JSON.parse(o.body);calls.push({u,o,b});
  if(calls.length===1)return Response.json({routes:[{distanceMeters:16093.4,duration:'1200s',legs:[{startLocation:point(35.1,-97),endLocation:point(35.2,-97)}]}],geocodingResults:{origin:{...geocode('p'),partialMatch:partial},destination:geocode('event')}})
  return Response.json({routes:[{distanceMeters:8046.7,duration:'600s',legs:[{}]}]})
 };
 const resolve=createGoogleStandardRouteResolver({apiKey:'synthetic',hq,eventPlaceIds:['event'],reserveBudget:async v=>{budgets.push(v);return allowed},request});
 return {calls,budgets,resolve};
}
test('resolver reserves exactly three requests, ignores client coordinates and private notes',async()=>{
 const {calls,budgets,resolve}=fixture();const r=await resolve({pickup,dropoff,stops:[],owner:'rider-a',origin:'HQ'});
 assert.deepEqual(budgets,[{owner:'rider-a',calls:3}]);assert.equal(calls.length,3);
 assert.deepEqual(calls[0].b.origin,{address:'Pickup A'});assert.deepEqual(calls[0].b.destination,{address:'Dropoff B'});
 assert.equal(JSON.stringify(calls[0].b).includes('private-code'),false);assert.equal(r.verified,true);assert.equal(r.event,true);assert.equal(r.passengerMiles,10);assert.equal(r.verifiedPoints.pickup.lat,35.1);
 assert.deepEqual(calls[1].b.origin,{location:{latLng:{latitude:35,longitude:-97}}});
});
test('resolver refuses missing budget, partial matches and wrong client place IDs',async()=>{
 const a=fixture({allowed:false});await assert.rejects(a.resolve({pickup,dropoff,stops:[],owner:'rider-a',origin:'HQ'}));assert.equal(a.calls.length,0);
 const b=fixture({partial:true});await assert.rejects(b.resolve({pickup,dropoff,stops:[],owner:'rider-a',origin:'HQ'}));assert.equal(b.calls.length,1);
 const c=fixture();await assert.rejects(c.resolve({pickup:{...pickup,placeId:'wrong'},dropoff,stops:[],owner:'rider-a',origin:'HQ'}));assert.equal(c.calls.length,1);
});
