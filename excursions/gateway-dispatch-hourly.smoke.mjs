import test from 'node:test';
import assert from 'node:assert/strict';
import {writeConflictInput,operationRequest,validBookingBody,dispatchWorkflowCommand,hourlyConflictInput,buildConflictCheck} from './dispatch-automation.local.mjs';
const start=Date.parse('2030-01-01T12:00:00Z');
const draft={phone:'4055550100',pickupMs:start,durationMinutes:120,passengers:3,eventName:'Fixture event',eventAddress:'B',pickup:'A',dropoff:'B',stops:[],venueId:'custom'};
const ex={id:'excursion-fixture',type:'EXCURSION',revision:2,status:'requested',pickupMs:start,durationMinutes:120,itinerary:{pickup:'A',dropoff:'B',stops:[]}};
const quote={operation:'create',data:{action:'excursionManual',command:{action:'quote',draft}}};
const create={operation:'create',data:{action:'excursionManual',command:{action:'create',draft,requestId:'stable',estimate:{estimatedTotalCents:12000,pickupFeeCents:0,minimumMinutes:60,policyVersion:'2026-12-17'},consent:{accepted:true,method:'written'}}}};
const review={operation:'update',bookingId:ex.id,data:{action:'reviewExcursion',reviewAction:'approve',expectedRevision:2,commandId:'review-x',reviewed:true,repositionMinutes:10}};
function route(t){const point={latLng:{latitude:35,longitude:-97}},routes={routes:[{distanceMeters:1609,duration:'420s',legs:[{distanceMeters:1609,duration:'420s',startLocation:point,endLocation:point}]}]};t.mock.method(globalThis,'fetch',async()=>Response.json(routes))}
test('hourly quote and actual booking approval are workflow-only and full retained interval is protected',async t=>{
 route(t);
 assert.equal(validBookingBody(quote.data,'POST'),false);assert.equal(validBookingBody(quote.data,'POST',true),true);
 assert.equal(await writeConflictInput({},quote),null);
 assert.equal((await writeConflictInput({GOOGLE_MAPS_SERVER_KEY:'fixture'},create)).excursionDurationMinutes,120);
 const env={GOOGLE_MAPS_SERVER_KEY:'fixture',DISPATCH_BOOKINGS:{fetch:async()=>Response.json({booking:ex})}};
 const guard=await writeConflictInput(env,review);assert.equal(guard.excursionDurationMinutes,120);assert.equal(guard.repositionMinutes,10);assert.equal(guard.bookingId,ex.id);
 assert.match((await writeConflictInput(env,{...review,data:{...review.data,repositionMinutes:1}})).error,/positioning changed/);
 const conflict=await buildConflictCheck({GOOGLE_MAPS_SERVER_KEY:'fixture',DISPATCH_BOOKINGS:{fetch:async()=>Response.json({protectedSlots:[{id:'other',kind:'standard',state:'confirmed',startMs:start+60*60000,endMs:start+90*60000}],pending:[],committed:[]})}},guard);
 assert.equal(conflict.assessment,'CONFLICT');assert.equal(conflict.candidate.passengerMinutes,120);
 assert.equal(validBookingBody(review.data,'PUT'),false);assert.equal(validBookingBody(review.data,'PUT',true),true);
 assert.equal(validBookingBody({...create.data,command:{...create.data.command,consent:{accepted:false,method:'written'}}},'POST',true),false);
});
test('hourly timing, cancel and review commands retain original revision, reject wrong ride type and unknown actions',async()=>{
 const env={DISPATCH_BOOKINGS:{fetch:async()=>Response.json({booking:ex})}};
 for(const data of [{action:'reviewExcursion',reviewAction:'decline',expectedRevision:2,commandId:'decline'},{action:'timeExcursion',timingAction:'finish',expectedRevision:2,commandId:'finish'},{action:'cancelExcursion',expectedRevision:2,commandId:'cancel'}]){
  const p={operation:'update',bookingId:ex.id,data};assert.equal(await writeConflictInput(env,p),null);
  assert.match((await writeConflictInput({DISPATCH_BOOKINGS:{fetch:async()=>Response.json({booking:{...ex,type:'ASAP'}})}},p)).error,/requires an excursion/);
  assert.match((await writeConflictInput(env,{...p,data:{...data,expectedRevision:3}})).error,/revision changed/);
  assert.deepEqual(operationRequest(p).body,data);
 }
 assert.equal(validBookingBody({action:'timeExcursion',timingAction:'settle',expectedRevision:2,commandId:'forged'},'PUT',true),false);
 let calls=0;const response=await dispatchWorkflowCommand(operationRequest(quote),{LEGACY_GATEWAY_SECRET:'fixture-only',BRC_PRIVATE_DISPATCH_WRITE_ENABLED:'true',DISPATCH_WRITES:{fetch:async(url,o)=>{calls++;assert.deepEqual(JSON.parse(o.body),quote.data);return Response.json({status:'quote'})}}},()=>assert.fail('public fallback'));
 assert.equal(calls,1);assert.equal((await response.json()).status,'quote');
});
test('owner-only workflow lookup forwards only bounded read-only queries',async()=>{
 const {DispatchAutomation}=await import('./dispatch-automation.local.mjs');const g=new DispatchAutomation();let reads=0;
 g.env={DISPATCH_BOOKINGS:{fetch:async(url,o)=>{reads++;const u=new URL(url);assert.equal(o.method,'GET');assert.equal(u.pathname,'/api/driver/bookings');assert.equal(u.searchParams.get('scope'),reads===1?'lookup':'venueStatus');assert.equal(u.searchParams.get(reads===1?'name':'query'),reads===1?'Fixture Rider':'Fixture Venue');return Response.json({status:'ok',items:[]})}}};
 const step={do:async(n,c,fn)=>fn()};
 for(const p of [{operation:'findRides',query:{name:'Fixture Rider',limit:8}},{operation:'venueStatus',query:{query:'Fixture Venue'}}])assert.equal((await g.run({payload:p},step)).ok,true);
 for(const p of [{operation:'findRides',query:{scope:'active'}},{operation:'findRides',query:{limit:21}},{operation:'venueStatus',query:{query:'Fixture Venue',sql:'SELECT *'}}])assert.equal((await g.run({payload:p},step)).status,400);
 assert.equal(reads,2);
});
