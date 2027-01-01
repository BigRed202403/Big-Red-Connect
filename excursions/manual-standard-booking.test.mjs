import test from 'node:test';import assert from 'node:assert/strict';import {createManualStandardBookingService,createManualStandardBookingHost} from './manual-standard-booking.mjs';import {createTrustedManualPosition,manualStandardQuote} from './manual-standard-pricing.mjs';
const actor={id:'owner@example.test',role:'owner'},now=Date.parse('2026-12-19T20:00:00Z'),origin='https://example.test';
const draft={phone:'4055550123',name:'Example',pickup:'A',dropoff:'B',stops:['C'],scheduledFor:null,passengers:4,notes:'',airport:'auto',tracking:true,gate:'',luggageCount:0};
const p=address=>({address,placeId:address,lat:35,lng:-97});
test('manual pricing retains legacy stop rule and manual airport override',()=>{
 const route={verified:true,origin:'LIVE',passengerMiles:12,passengerMinutes:30,pickupDistanceMiles:11,positioningMiles:11,positioningMinutes:15,returnMiles:5,returnMinutes:10,airport:false,verifiedPoints:{stops:[p('C')]}};
 const q=manualStandardQuote({route,airportOverride:'auto'});assert.equal(q.estimateCents,2750);
 assert.equal(manualStandardQuote({route,airportOverride:'yes'}).estimateCents,3750);
});
test('manual GPS uses trusted binding only when fresh; otherwise HQ is available',async()=>{
 const fresh=createTrustedManualPosition({clock:()=>now,locationService:{fetch:async()=>Response.json({lat:35,lng:-97,timestamp:new Date(now-1000).toISOString()})}});assert.deepEqual(await fresh(),{lat:35,lng:-97});
 const stale=createTrustedManualPosition({clock:()=>now,locationService:{fetch:async()=>Response.json({lat:35,lng:-97,timestamp:new Date(now-900000).toISOString()})}});assert.equal(await stale(),null);
});
test('manual request quotes from live GPS only for ASAP; unreviewed phone remains driver-only and retry is stable',async()=>{
 let stored=null,routeCalls=0,quotes=new Map(),selectedOrigin;
 const coordinator={beginStandardQuote:async(_,k)=>quotes.has(k)?{state:'ready',quote:quotes.get(k)}:{state:'new',token:'token'},completeStandardQuote:async(_,k,t,q)=>{quotes.set(k,q);return true},findManualStandard:async()=>stored?{status:'requested',id:stored.id}:null,createManualStandard:async(a,o,h,b)=>{assert.equal(o,null);stored=b;return {status:'requested',id:b.id}}};
 const service=createManualStandardBookingService({coordinator,clock:()=>now,resolveReviewedRider:async()=>null,resolveRoute:async input=>{routeCalls++;selectedOrigin=input.origin;return {verified:true,origin:input.origin==='HQ'?'HQ':'LIVE',passengerMiles:12,passengerMinutes:30,pickupDistanceMiles:11,positioningMiles:11,positioningMinutes:15,returnMiles:5,returnMinutes:10,airport:false,verifiedPoints:{pickup:p('A'),dropoff:p('B'),stops:[p('C')]}}}});
 const quote=await service(actor,{action:'quote',draft});assert.equal(selectedOrigin,'MANUAL_LIVE');assert.equal(quote.estimateCents,2750);
 assert.equal((await service(actor,{action:'create',draft,requestId:'id',estimateCents:1})).status,'quote_changed');assert.equal(stored,null);
 const saved=await service(actor,{action:'create',draft,requestId:'id',estimateCents:2750});assert.equal(stored.type,'ASAP');assert.equal(stored.rider.riderId,null);assert.equal(stored.metadata.identityReviewRequired,true);
 assert.deepEqual(await service(actor,{action:'create',draft,requestId:'id',estimateCents:2750}),saved);assert.equal(routeCalls,1);
 await service(actor,{action:'quote',draft:{...draft,scheduledFor:new Date(now+3600000).toISOString()}});assert.equal(selectedOrigin,'HQ');
});
test('manual host prevents client price, coordinates or rider identity injection',async()=>{
 let calls=0;const host=createManualStandardBookingHost({origin,authenticate:async()=>actor,isReady:e=>e.on,clock:()=>now,service:async()=>{calls++;return {status:'quote',estimateCents:2750}}});
 const req=b=>new Request(origin+'/secure-admin/standard-bookings/manual',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(b)});
 assert.equal((await host(req({action:'quote',draft}),{on:false})).status,404);
 assert.equal((await host(req({action:'quote',draft:{...draft,riderId:'rider-injected'}}),{on:true})).status,400);
 assert.equal((await host(req({action:'quote',draft}),{on:true})).status,200);assert.equal(calls,1);
});


test('manual quote returns fixed diagnostic categories without exposing underlying data or bypassing the budget',async()=>{
 const req=b=>new Request(origin+'/secure-admin/standard-bookings/manual',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(b)});
 const goodRoute={verified:true,origin:'HQ',passengerMiles:12,passengerMinutes:30,pickupDistanceMiles:11,positioningMiles:11,positioningMinutes:15,returnMiles:5,returnMinutes:10,airport:false,verifiedPoints:{pickup:p('A'),dropoff:p('B'),stops:[p('C')]}};
 const cases=[
  ['QUOTE_CACHE_READ_UNAVAILABLE',{begin:async()=>{throw Error('private-secret')}},0],
  ['QUOTE_PENDING',{begin:async()=>({state:'pending'})},0],
  ['QUOTE_ROUTE_BUDGET',{route:async()=>{throw Error('Routing budget unavailable')}},1],
  ['QUOTE_ROUTE_VERIFICATION',{route:async()=>{throw Error('Exact resolved address required')}},1],
  ['QUOTE_ROUTE_RESPONSE',{route:async()=>{throw Error('Route unavailable')}},1],
  ['QUOTE_ROUTE_UNAVAILABLE',{route:async()=>{throw Error('private-secret 4055550123')}},1],
  ['QUOTE_PRICING_UNAVAILABLE',{route:async()=>({verified:false})},1],
  ['QUOTE_CACHE_WRITE_UNAVAILABLE',{complete:async()=>{throw Error('private-secret')}},1],
  ['QUOTE_LEASE_EXPIRED',{complete:async()=>false},1],
 ];
 for(const [code,overrides,expectedCalls] of cases){
  let routeCalls=0,writes=0;
  const service=createManualStandardBookingService({clock:()=>now,resolveReviewedRider:async()=>null,coordinator:{
   beginStandardQuote:overrides.begin??(async()=>({state:'new',token:'token'})),
   completeStandardQuote:overrides.complete??(async()=>true),
   createManualStandard:async()=>{writes++;throw Error('unexpected write')},
  },resolveRoute:async()=>{routeCalls++;return overrides.route?overrides.route():goodRoute}});
  const host=createManualStandardBookingHost({origin,authenticate:async()=>actor,isReady:()=>true,clock:()=>now,service});
  const res=await host(req({action:'quote',draft:{...draft,venueSponsorshipRequired:true}}),{});
  assert.equal(res.status,503,code);
  assert.deepEqual(await res.json(),{error:'manual dispatch unavailable',code});
  assert.equal(routeCalls,expectedCalls,code);assert.equal(writes,0);
 }
});
test('historical import uses exactly reviewed fare and a stable actual request; replay avoids route and never creates a prospective ride',async()=>{
 let saved=null,routeCalls=0;
 const historical={action:'historicalVenueImport',draft:{...draft,name:'',phone:'4055550123',tracking:false,venueSponsorshipRequired:true},sourceReference:'ACfixture-history',serviceDate:'2026-12-19',confirmedCompleted:true,sponsor:{accountId:'fixture-venue',manualRequesterPhone:'+14055550123',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:2250}};
 const coordinator={beginStandardQuote:async()=>({state:'new',token:'token'}),completeStandardQuote:async()=>true,findHistoricalVenue:async(a,id)=>saved?{status:'completed',id,revision:3,replayed:true}:null,importHistoricalVenue:async(a,c)=>{saved=c;return {status:'completed',id:c.booking.id,revision:3}},createManualStandard:()=>assert.fail('prospective booking')};
 const service=createManualStandardBookingService({clock:()=>now,coordinator,resolveReviewedRider:()=>assert.fail('requester is not the rider'),resolveRoute:async()=>{routeCalls++;return {verified:true,origin:'HQ',passengerMiles:12,passengerMinutes:30,pickupDistanceMiles:11,positioningMiles:11,positioningMinutes:15,returnMiles:5,returnMinutes:10,airport:false,verifiedPoints:{pickup:p('A'),dropoff:p('B'),stops:[p('C')]}}}});
 const host=createManualStandardBookingHost({origin,authenticate:async()=>actor,isReady:()=>true,clock:()=>now,service});
 const req=b=>new Request(origin+'/secure-admin/standard-bookings/manual',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(b)});
 for(const bad of [{...historical,confirmedCompleted:false},{...historical,serviceDate:'2026-12-18'},{...historical,sponsor:{...historical.sponsor,manualRequesterPhone:'+14055550999'}},{...historical,draft:{...historical.draft,scheduledFor:new Date(now+3600000).toISOString()}}])assert.equal((await host(req(bad),{})).status,400);
 assert.equal((await host(req(historical),{})).status,200);assert.equal(routeCalls,1);
 assert.equal(saved.booking.rider.riderId,null);assert.equal(saved.booking.pricing.estimate,22.5);assert.equal(saved.booking.metadata.historicalRouteEstimate,true);assert.equal(saved.booking.scheduledFor,null);
 const replay=await(await host(req(historical),{})).json();assert.equal(replay.replayed,true);assert.equal(routeCalls,1);
});

test('manual quote and creation deny parties above four before routing or writes',async()=>{
 let calls=0;const service=createManualStandardBookingService({coordinator:{beginStandardQuote:()=>assert.fail('route budget consumed'),createManualStandard:()=>assert.fail('reservation written')},clock:()=>now,resolveReviewedRider:()=>assert.fail('identity lookup'),resolveRoute:()=>assert.fail('route lookup')});
 const host=createManualStandardBookingHost({origin,authenticate:async()=>actor,isReady:()=>true,clock:()=>now,service:async(a,input)=>{calls++;return service(a,input)}});
 const req=b=>new Request(origin+'/secure-admin/standard-bookings/manual',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(b)});
 for(const passengers of [5,6,7]){
  for(const action of ['quote','create']){
   const input={action,draft:{...draft,passengers},...(action==='create'?{requestId:'capacity-test',estimateCents:2750}:{})};
   const r=await host(req(input),{});assert.equal(r.status,400);
   assert.deepEqual(await r.json(),{error:'passenger capacity exceeded',code:'PASSENGER_CAPACITY_EXCEEDED',maxPassengers:4});
   await assert.rejects(service(actor,input),/Invalid manual request/);
  }
 }
 assert.equal(calls,0);
});
