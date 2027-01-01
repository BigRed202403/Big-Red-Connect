import test from 'node:test';import assert from 'node:assert/strict';import {createSecureStandardEditService,createSecureStandardEditHost} from './secure-standard-edit.mjs';
const actor={role:'owner',id:'owner@example.test'},now=Date.parse('2026-12-19T20:00:00Z'),scheduledFor=new Date(now+3600000).toISOString(),origin='https://example.test';
const draft={name:'Example',phone:'4055550100',pickup:'A',dropoff:'B',stops:[],scheduledFor,passengers:2,luggageCount:0,notes:'new note',manualTimeText:'',tracking:false};
const booking={id:'ride-a',source:'MANUAL',type:'RESERVATION',status:'ACCEPTED',scheduledFor,pickup:{address:'A'},dropoff:{address:'B'},stops:[],rider:{riderId:'rider-a',name:'Example',phone:'4055550100'},metadata:{verifiedPositioningMinutes:10},metrics:{minutes:20},pricing:{estimate:10}};
const input={id:booking.id,expectedRevision:1,commandId:'edit-a',draft,estimateCents:null};
test('note edit avoids route calls and phone change needs identity review',async()=>{
 let calls=0;const service=createSecureStandardEditService({coordinator:{readDriverStandard:async()=>({revision:1,booking}),editDriverStandard:async(a,c)=>{calls++;assert.deepEqual(a,actor);assert.equal(c.changes.rider.riderId,'rider-a');assert.equal(c.changes.metadata.notes,'new note');assert.equal(c.window,undefined);return {status:'updated',revision:2}}},resolveRoute:()=>assert.fail(),resolveWindow:()=>assert.fail(),clock:()=>now});
 assert.equal((await service(actor,{...input,draft:{...draft,phone:'4055559999'}})).status,'identity_review_required');assert.equal(calls,0);assert.equal((await service(actor,input)).status,'updated');assert.equal(calls,1);
});
test('accepted route edit requires new server quote confirmation and verified slot',async()=>{
 let saved=0,cache;const p=address=>({address,placeId:address,lat:35,lng:-97});
 const service=createSecureStandardEditService({coordinator:{readDriverStandard:async()=>({revision:1,booking}),beginStandardQuote:async()=>cache?{state:'ready',quote:cache}:{state:'new',token:'token'},completeStandardQuote:async(a,k,t,q)=>{cache=q;return true},editDriverStandard:async(a,c)=>{saved++;assert.equal(c.changes.dropoff.address,'C');assert.equal(c.changes.pricing.estimate,10);assert.equal(c.window.startMs,now);return {status:'updated',revision:2}}},resolveRoute:async()=>({verified:true,origin:'HQ',airport:false,passengerMiles:5,passengerMinutes:20,pickupDistanceMiles:1,positioningMiles:1,positioningMinutes:1,returnMiles:1,returnMinutes:1,verifiedPoints:{pickup:p('A'),dropoff:p('C'),stops:[]}}),resolveWindow:async()=>({startMs:now,endMs:now+3600000,bufferMs:0}),clock:()=>now});
 const changed={...input,draft:{...draft,dropoff:'C'}};
 assert.deepEqual(await service(actor,changed),{status:'quote_changed',estimateCents:1000});assert.equal(saved,0);
 assert.equal((await service(actor,{...changed,estimateCents:1000})).status,'updated');assert.equal(saved,1);
});
test('driver edit host rejects arbitrary riderId and refund/payment metadata',async()=>{
 let calls=0;const host=createSecureStandardEditHost({origin,authenticate:async()=>actor,isReady:e=>e.on,service:async()=>{calls++;return {status:'updated',revision:2}}});
 const req=b=>new Request(origin+'/secure-admin/standard-bookings/edit',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(b)});
 assert.equal((await host(req(input),{on:false})).status,404);assert.equal((await host(req({...input,draft:{...draft,riderId:'forged'}}),{on:true})).status,400);assert.equal((await host(req(input),{on:true})).status,200);assert.equal(calls,1);
});

test('partial owner destination correction uses authoritative remaining fields and never writes on quote preview',async()=>{
 let saved=0,cache;const p=address=>({address,placeId:address,lat:35,lng:-97});
 const service=createSecureStandardEditService({coordinator:{readDriverStandard:async()=>({revision:1,booking:{...booking,status:'COMPLETED',rider:{...booking.rider,partySize:3},metadata:{...booking.metadata,notes:'old note'}}}),beginStandardQuote:async()=>cache?{state:'ready',quote:cache}:{state:'new',token:'token'},completeStandardQuote:async(a,k,t,q)=>{cache=q;return true},editDriverStandard:async(a,c)=>{saved++;assert.equal(c.changes.dropoff.address,'C');assert.equal(c.changes.rider.partySize,3);assert.equal(c.changes.metadata.notes,'old note');assert.equal(c.window,undefined);return {status:'updated',revision:2}}},resolveRoute:async()=>({verified:true,origin:'HQ',airport:false,passengerMiles:5,passengerMinutes:20,pickupDistanceMiles:1,positioningMiles:1,positioningMinutes:1,returnMiles:1,returnMinutes:1,verifiedPoints:{pickup:p('A'),dropoff:p('C'),stops:[]}}),resolveWindow:()=>assert.fail(),clock:()=>now});
 const changed={id:booking.id,expectedRevision:1,commandId:'partial',patch:{dropoff:'C'},estimateCents:null};
 assert.deepEqual(await service(actor,changed),{status:'quote_changed',estimateCents:1000});assert.equal(saved,0);assert.equal((await service(actor,{...changed,estimateCents:1000})).status,'updated');assert.equal(saved,1);
 await assert.rejects(service(actor,{...changed,patch:{riderId:'forged'}}));
});

test('open ride capacity is capped at four; unrelated edits and truthful closed history stay editable',async()=>{
 let current={...booking,rider:{...booking.rider,partySize:4}},writes=0;
 const service=createSecureStandardEditService({coordinator:{readDriverStandard:async()=>({revision:1,booking:current}),editDriverStandard:async()=>{writes++;return {status:'updated',revision:2}}},resolveRoute:()=>assert.fail('route lookup'),resolveWindow:()=>assert.fail('window lookup'),clock:()=>now});
 const change=passengers=>({id:booking.id,expectedRevision:1,commandId:'cap-edit',patch:{passengers},estimateCents:null});
 for(const status of ['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP']){
  current={...current,status};assert.deepEqual(await service(actor,change(5)),{status:'capacity_exceeded'});
 }
 assert.equal(writes,0);assert.equal((await service(actor,change(4))).status,'updated');
 current={...current,rider:{...current.rider,partySize:5}};assert.equal((await service(actor,{...change(5),patch:{notes:'existing historic count retained'}})).status,'updated');
 current={...current,status:'COMPLETED',rider:{...current.rider,partySize:4}};assert.equal((await service(actor,change(5))).status,'updated');
 assert.equal(writes,3);
});
