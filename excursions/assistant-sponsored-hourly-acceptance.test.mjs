// Isolated acceptance harness: actual private command hosts and SQLite coordinator; synthetic route, verified rider and sponsor boundary only. No provider, customer, live booking or external communication.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {createPrivateDispatchWriteHost} from './private-dispatch-write.mjs';
import {createManualStandardBookingService,createManualStandardBookingHost} from './manual-standard-booking.mjs';
import {createSecureStandardEditService,createSecureStandardEditHost} from './secure-standard-edit.mjs';
import {createStandardDriverBookingHost,createVerifiedStandardWindowResolver} from './secure-standard-driver-host.mjs';
import {createManualExcursionService,createManualExcursionHost} from './manual-excursion-booking.mjs';
import {createOwnerExcursionReviewHost} from './owner-excursion-review-host.mjs';
import {createExcursionCancellationHost} from './excursion-cancellation-host.mjs';
import {readDriverPayment} from './financial-reconciliation.mjs';

const now=Date.parse('2027-01-03T18:00:00Z'), min=60000, pickup=now+120*min;
const actor={role:'owner',id:'owner@example.test'}, origin='https://fixture.example.test', base='https://bigred-bookings.bigredtransportation.workers.dev';
const auth=async()=>actor, ready=()=>true, point=address=>({address,placeId:'fixture-'+address,lat:35,lng:-97});
const fail=()=>assert.fail('unexpected service/provider call');
function fixture(t,env){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return{toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 return {db,c:new BookingCoordinator({storage},env),count:(table)=>db.prepare('SELECT count(*) AS n FROM '+table).get().n};
}
async function call(host,path,method,b,status=200){const resp=await host(new Request(base+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}),{});const data=await resp.json();assert.equal(resp.status,status,JSON.stringify(data));return data}
const createPath='/api/admin/bookings/manual',path=id=>'/api/driver/bookings/'+id;

test('venue-sponsored full private command path: quote, request, edit, verified sponsor acceptance, edit, cancellation releases slot and never bills',async t=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_VENUE_BILLING_ENABLED:'true',EXCURSION_VENUE_ACCOUNTS:JSON.stringify({'fixture-venue':{active:true,customerId:'synthetic'}})};
 const {c,db,count}=fixture(t,env);
 const route=async({pickup,dropoff,stops})=>({verified:true,origin:'HQ',airport:false,passengerMiles:12,passengerMinutes:30,pickupDistanceMiles:11,positioningMiles:11,positioningMinutes:15,returnMiles:5,returnMinutes:10,verifiedPoints:{pickup:point(pickup.address),dropoff:point(dropoff.address),stops:stops.map(x=>point(x.address))}});
 const window=createVerifiedStandardWindowResolver({bufferMinutes:15});
 const service=createManualStandardBookingService({coordinator:c,resolveRoute:route,resolveReviewedRider:async()=>null,clock:()=>now});
 const coord={readDriverStandard:(...a)=>c.readDriverStandard(...a),listDriverStandard:(...a)=>c.listDriverStandard(...a),transitionDriverStandard:async(a,command)=>{
   const s=command.sponsor;if(s?.manualRequesterPhone){if(s.manualRequesterPhone!=='+14055550123'||s.accountId!=='fixture-venue')return {status:'conflict'};const {manualRequesterPhone,...approval}=s;return c.transitionDriverStandard(a,{...command,sponsor:{...approval,inquiryId:'MANUAL-'+ 'b'.repeat(64)}},now,{id:'fixture-venue',active:true})}return c.transitionDriverStandard(a,command,now)
 }};
 const editCoord={readDriverStandard:(...a)=>c.readDriverStandard(...a),editDriverStandard:(a,cx)=>c.editDriverStandard(a,cx,now)};
 const host=createPrivateDispatchWriteHost({origin,isReady:ready,manual:createManualStandardBookingHost({origin,authenticate:auth,isReady:ready,service,clock:()=>now}),transition:createStandardDriverBookingHost({origin,authenticate:auth,isReady:ready,coordinator:coord,resolveWindow:window,clock:()=>now}),edit:createSecureStandardEditHost({origin,authenticate:auth,isReady:ready,service:createSecureStandardEditService({coordinator:editCoord,resolveRoute:route,resolveWindow:window,clock:()=>now})})});
 const draft={phone:'4055550123',name:'',pickup:'Venue fixture',dropoff:'Destination fixture',stops:[],scheduledFor:new Date(pickup).toISOString(),passengers:3,notes:'Synthetic venue requester, no passenger phone',airport:'auto',tracking:false,gate:'',luggageCount:0,venueSponsorshipRequired:true};
 const q=await call(host,createPath,'POST',{action:'quote',draft});assert.equal(q.status,'quote');assert.ok(q.estimateCents>0);
 const created=await call(host,createPath,'POST',{action:'create',draft,requestId:'fixture-venue-create',estimateCents:q.estimateCents});assert.equal(created.status,'requested');
 const id=created.id,read=()=>c.readDriverStandard(actor,id);
 assert.equal(read().booking.status,'REQUESTED');assert.equal(read().revision,1);assert.equal(read().booking.metadata.venueSponsorshipRequired,true);
 assert.equal((await call(host,path(id),'PUT',{action:'edit',expectedRevision:1,commandId:'fixture-venue-edit',patch:{passengers:4},estimateCents:null})).revision,2);
 assert.equal(read().booking.rider.partySize,4);
 await call(host,path(id),'PUT',{action:'transition',expectedRevision:2,commandId:'fixture-venue-wrong-payer',status:'ACCEPTED',paymentMethod:'cash'},409);
 const sponsor={accountId:'fixture-venue',manualRequesterPhone:'+14055550123',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:q.estimateCents};
 await call(host,path(id),'PUT',{action:'transition',expectedRevision:2,commandId:'fixture-venue-wrong-rep',status:'ACCEPTED',sponsor:{...sponsor,manualRequesterPhone:'+14055550124'}},409);
 const accepted=await call(host,path(id),'PUT',{action:'transition',expectedRevision:2,commandId:'fixture-venue-accept',status:'ACCEPTED',sponsor});assert.equal(accepted.revision,3);
 assert.equal(read().booking.status,'ACCEPTED');assert.equal(read().booking.venueBilling.accountId,'fixture-venue');assert.equal(count('reservations'),1);assert.equal(count('venue_receivables'),0);
 assert.equal((await call(host,path(id),'PUT',{action:'edit',expectedRevision:3,commandId:'fixture-venue-accepted-edit',patch:{notes:'synthetic accepted amendment'},estimateCents:null})).revision,4);
 assert.equal(read().booking.metadata.notes,'synthetic accepted amendment');assert.equal(read().booking.venueBilling.approvedFareCents,q.estimateCents);
 assert.equal((await call(host,path(id),'PUT',{action:'transition',expectedRevision:4,commandId:'fixture-venue-cancel',status:'CANCELLED'})).revision,5);
 assert.equal(read().booking.status,'CANCELLED');assert.equal(count('reservations'),0);assert.equal(count('venue_receivables'),0);assert.equal(count('payment_references'),0);assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,0);
 console.log(JSON.stringify({ride:'venue-sponsored',quoteCents:q.estimateCents,states:['REQUESTED r1','EDIT r2','ACCEPTED r3','EDIT r4','CANCELLED r5'],slotCount:count('reservations'),receivables:count('venue_receivables'),paymentRefs:count('payment_references'),wrongSponsorRejected:true,ordinaryTenderRejected:true}));
});

test('private hourly full private command path: quote, reviewed fixture consent, request, edit, owner approval holds without fake deposit, extend and cancel',async t=>{
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_MANUAL_OWNER_ENABLED:'true'};
 const {c,db,count}=fixture(t,env);
 const pricing={highDemand:false,pickupFeeCents:0,venueLabel:'Custom itinerary',pickupTravelMinutes:15};
 const service=createManualExcursionService({clock:()=>now,resolvePricing:async()=>pricing,resolveReviewedRider:async(a,phone)=>phone==='+14055550100'?{riderId:'rider-fixture',phone}:null,coordinator:{findManualExcursion:(...a)=>c.findManualExcursion(...a),createManualExcursion:(...a)=>c.createManualExcursion(...a,now),recoverManualExcursion:(...a)=>c.recoverManualExcursion(...a)}});
 const host=createPrivateDispatchWriteHost({origin,isReady:ready,manual:fail,transition:fail,edit:fail,manualExcursion:createManualExcursionHost({origin,authenticate:auth,isReady:ready,service}),amendExcursion:createOwnerExcursionReviewHost({origin,authenticate:auth,isReady:ready,dispatch:(a,cmd)=>cmd.action==='amend'?c.executeOwnerExcursionAmend(cmd,a,{...pricing,minimumMinutes:60},now):c.executeOwnerExcursionReview(cmd,a,{holdMinutes:60,bufferMinutes:15},now)}),cancellationExcursion:createExcursionCancellationHost({origin,role:'owner',authenticate:auth,isReady:ready,dispatch:(a,cmd)=>c.executeExcursionCancellation(cmd,a,now+min)})});
 const draft={phone:'4055550100',pickupMs:pickup,durationMinutes:120,passengers:3,eventName:'Synthetic tour',eventAddress:'Fixture event',pickup:'Fixture pickup',stops:['Fixture stop'],dropoff:'Fixture dropoff',venueId:'custom'};
 const q=await call(host,createPath,'POST',{action:'excursionManual',command:{action:'quote',draft:{...draft,phone:''}}});assert.equal(q.status,'quote');assert.equal(q.estimate.estimatedTotalCents,12000);assert.equal(q.estimate.reservationCents,6000);
 const estimate={estimatedTotalCents:q.estimate.estimatedTotalCents,pickupFeeCents:q.estimate.pickupFeeCents,minimumMinutes:q.estimate.minimumMinutes,policyVersion:q.estimate.policyVersion};
 const created=await call(host,createPath,'POST',{action:'excursionManual',command:{action:'create',draft,requestId:'fixture-hourly-create',estimate,consent:{accepted:true,method:'written'}}});
 assert.equal(created.status,'requested');const id=created.bookingId,read=()=>c.readOwnerExcursionAmendment(actor,id);
 assert.equal(read().revision,1);assert.equal(read().booking.status,'requested');assert.equal(read().booking.paidCents,0);
 assert.equal((await call(host,path(id),'PUT',{action:'amendExcursion',expectedRevision:1,commandId:'fixture-hourly-edit',patch:{passengers:4},estimateCents:null,reviewed:true})).revision,2);
 assert.equal(read().booking.passengers,4);
 assert.equal((await call(host,path(id),'PUT',{action:'reviewExcursion',reviewAction:'approve',expectedRevision:2,commandId:'fixture-hourly-approve',reviewed:true,repositionMinutes:15})).revision,3);
 assert.equal(read().booking.status,'awaiting_payment');assert.equal(count('reservations'),1);assert.equal(read().booking.paidCents,0);
 const held=read().booking.holdExpiresMs;
 const extend={action:'amendExcursion',expectedRevision:3,commandId:'fixture-hourly-extend',patch:{durationMinutes:135},estimateCents:null,reviewed:true};
 const revised=await call(host,path(id),'PUT',extend,409);assert.equal(revised.estimateCents,13500);
 assert.equal((await call(host,path(id),'PUT',{...extend,estimateCents:13500})).revision,4);
 assert.equal(read().booking.durationMinutes,135);assert.equal(read().booking.holdExpiresMs,held);assert.equal(read().booking.paidCents,0);
 const cancel=await call(host,path(id),'PUT',{action:'cancelExcursion',expectedRevision:4,commandId:'fixture-hourly-cancel'});assert.equal(cancel.revision,5);assert.equal(cancel.refundDueCents,0);
 assert.equal(read().booking.status,'cancelled');assert.equal(count('reservations'),0);assert.equal(count('payment_references'),0);assert.equal(read().booking.paidCents,0);
 console.log(JSON.stringify({ride:'hourly',quoteCents:q.estimate.estimatedTotalCents,requiredDeposit:q.estimate.reservationCents,states:['requested r1','edit r2','awaiting_payment r3','extend r4','cancelled r5'],revisedCents:revised.estimateCents,slotCount:count('reservations'),paymentRefs:count('payment_references'),refundDue:cancel.refundDueCents}));
});
