import test from 'node:test';import assert from 'node:assert/strict';import {createGoogleStandardRouteResolver} from './google-standard-route.mjs';
const hq={lat:35,lng:-97},point=(latitude,longitude)=>({latLng:{latitude,longitude}});
const pickup={address:'Pickup A',lat:0,lng:0,gate:'private-code'},dropoff={address:'Dropoff B',name:'ignore',lat:1,lng:1};
const geocode=(placeId,type=['street_address'])=>({placeId,type,geocoderStatus:{code:0}});
function fixture({allowed=true,partial=false,eventPlaceIds=['event'],airportPlaceIds=[],destinationType=['street_address']}={}){
 const calls=[],budgets=[];
 const request=async(u,o)=>{const b=JSON.parse(o.body);calls.push({u,o,b});
  if(calls.length===1)return Response.json({routes:[{distanceMeters:16093.4,duration:'1200s',legs:[{startLocation:point(35.1,-97),endLocation:point(35.2,-97)}]}],geocodingResults:{origin:{...geocode('p'),partialMatch:partial},destination:geocode('event',destinationType)}})
  return Response.json({routes:[{distanceMeters:8046.7,duration:'600s',legs:[{}]}]})
 };
 const resolve=createGoogleStandardRouteResolver({apiKey:'synthetic',hq,eventPlaceIds,airportPlaceIds,reserveBudget:async v=>{budgets.push(v);return allowed},request});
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

test('permanent fare aliases work with empty place ID lists after exact geocoding',async()=>{
 for(const label of ['PAYCOM CENTER','Riverwind Casino','Lucky Star','Gaylord Family Oklahoma Memorial Stadium','Boone Pickens Stadium','Chickasaw Bricktown Ballpark','Memorial Stadium','OU Stadium','OSU Stadium']){
  const {resolve}=fixture({eventPlaceIds:[]});const result=await resolve({pickup,dropoff:{address:label},stops:[],owner:'rider-a',origin:'HQ'});assert.equal(result.event,true,label);assert.equal(result.airport,false);
 }
 for(const label of ['Will Rogers World','Example Airport']){
  const {resolve}=fixture({eventPlaceIds:[]});const result=await resolve({pickup:{address:label},dropoff,stops:[],owner:'rider-a',origin:'HQ'});assert.equal(result.airport,true,label);assert.equal(result.event,false);
 }
 const a=fixture({eventPlaceIds:[]});const ordinary=await a.resolve({pickup:{...pickup,name:'Paycom Center',types:['airport']},dropoff:{...dropoff,name:'Airport'},stops:[],owner:'rider-a',origin:'HQ'});assert.equal(ordinary.event,false);assert.equal(ordinary.airport,false);
 const b=fixture({eventPlaceIds:[],airportPlaceIds:['event']});assert.equal((await b.resolve({pickup,dropoff,stops:[],owner:'rider-a',origin:'HQ'})).airport,true);
 const c=fixture({eventPlaceIds:[],destinationType:['airport']});assert.equal((await c.resolve({pickup,dropoff,stops:[],owner:'rider-a',origin:'HQ'})).airport,true);
 const partial=fixture({partial:true,eventPlaceIds:[]});await assert.rejects(partial.resolve({pickup:{address:'Paycom Center'},dropoff,stops:[],owner:'rider-a',origin:'HQ'}));assert.equal(partial.calls.length,1);
});
