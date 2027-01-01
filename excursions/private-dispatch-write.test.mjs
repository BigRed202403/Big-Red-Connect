import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateDispatchWriteHost} from './private-dispatch-write.mjs';
const base='https://bigred-bookings.bigredtransportation.workers.dev',origin='https://example.test';
function setup(ready=true){
 const calls=[];
 const service=kind=>async req=>{calls.push({kind,url:req.url,headers:Object.fromEntries(req.headers),body:await req.json()});return Response.json({status:'ok'})};
 const host=createPrivateDispatchWriteHost({origin,isReady:()=>ready,manual:service('manual'),transition:service('transition'),edit:service('edit')});
 return {calls,request:(path,method,body,headers={})=>host(new Request(base+path,{method,headers:{'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),{})};
}
test('private writes disabled by default; old payloads and arbitrary paths cannot mutate',async()=>{
 const off=setup(false);assert.equal((await off.request('/api/admin/bookings/manual','POST',{action:'quote',draft:{}})).status,404);assert.equal(off.calls.length,0);
 const x=setup();for(const [path,method,body,expected] of [
 ['/api/admin/bookings/manual','POST',{rider_phone:'5550100000'},400],
 ['/api/driver/bookings/ride-1','PUT',{status:'ACCEPTED'},400],
 ['/api/driver/bookings/ride-1','PUT',{action:'transition',status:'ACCEPTED',commandId:'stable',expectedRevision:0},400],
 ['/api/driver/bookings/ride-1','PUT',{action:'transition',status:'ACCEPTED',commandId:'stable',expectedRevision:1,riderId:'rider-forged'},400],
 ['/api/driver/bookings/ride-1?scope=all','PUT',{},404],
 ['/api/bookings/ride-1','DELETE',{},404],
 ['/api/admin/bookings/manual','POST',{action:'create',draft:{},requestId:'stable'},400]])assert.equal((await x.request(path,method,body)).status,expected);
 assert.equal(x.calls.length,0)
});
test('manual quote and create preserve caller request id and acknowledged estimate, never forwarded identity headers',async()=>{
 const x=setup(),draft={pickup:'Example A',dropoff:'Example B'};
 assert.equal((await x.request('/api/admin/bookings/manual','POST',{action:'quote',draft},{'Cf-Access-Jwt-Assertion':'forged'})).status,200);
 const b={action:'create',draft,requestId:'stable-id',estimateCents:2500};
 assert.equal((await x.request('/api/admin/bookings/manual','POST',b)).status,200);
 assert.deepEqual(x.calls.map(c=>c.kind),['manual','manual']);assert.deepEqual(x.calls[1].body,b);
 assert.equal(x.calls[0].headers['cf-access-jwt-assertion'],undefined);assert.equal(x.calls[0].headers.origin,origin);
});
test('transition and edit retain immutable revision and command id, booking id only from route',async()=>{
 const x=setup(),p='/api/driver/bookings/ride-1',cmd={expectedRevision:3,commandId:'stable',status:'ACCEPTED',paymentMethod:'cash'};
 assert.equal((await x.request(p,'PUT',{action:'transition',...cmd})).status,200);
 assert.deepEqual(x.calls[0].body,cmd);assert.equal(x.calls[0].url,origin+'/secure-admin/standard-bookings?id=ride-1');
 const edit={expectedRevision:4,commandId:'edit-1',draft:{pickup:'A'},estimateCents:null};
 assert.equal((await x.request(p,'PUT',{action:'edit',...edit})).status,200);assert.deepEqual(x.calls[1].body,{id:'ride-1',...edit});
 assert.equal((await x.request(p,'PUT',{action:'edit',...edit,id:'other'})).status,400);
});
test('response and conflict status preserved; oversized payload rejected before service',async()=>{
 const x=setup();assert.equal((await x.request('/api/admin/bookings/manual','POST',{action:'quote',draft:{notes:'x'.repeat(5000)}})).status,400);
 assert.equal(x.calls.length,0);
 const downstream=async()=>Response.json({status:'quote_changed',estimateCents:3000},{status:409});
 const host=createPrivateDispatchWriteHost({origin,isReady:()=>true,manual:downstream,transition:downstream,edit:downstream});
 const res=await host(new Request(base+'/api/admin/bookings/manual',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'quote',draft:{}})}),{});
 assert.equal(res.status,409);assert.deepEqual(await res.json(),{status:'quote_changed',estimateCents:3000});
});

test('private excursion amendment is routed through trusted owner review with revision and route ID',async()=>{
 const host=createPrivateDispatchWriteHost({origin,isReady:()=>true,manual:()=>assert.fail(),transition:()=>assert.fail(),edit:()=>assert.fail(),amendExcursion:async r=>{assert.equal(r.url,origin+'/secure-admin/excursions/review');assert.equal(r.headers.get('Authorization'),null);return Response.json(await r.json())}});
 const body={action:'amendExcursion',expectedRevision:4,commandId:'amend-a',patch:{description:'Updated route'},estimateCents:null,reviewed:true};
 const req=b=>new Request(base+'/api/driver/bookings/excursion-a',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'forged'},body:JSON.stringify(b)});
 assert.deepEqual(await(await host(req(body),{})).json(),{...body,action:'amend',id:'excursion-a'});
 assert.equal((await host(req({...body,id:'other'}),{})).status,400);
 assert.equal((await host(req({...body,reviewed:false}),{})).status,400);
});

test('assistant payment reconciliation is delegated to the existing authenticated ledger without caller booking or new charge/refund initiation',async()=>{
 const host=createPrivateDispatchWriteHost({origin,isReady:()=>true,manual:()=>assert.fail(),transition:()=>assert.fail(),edit:()=>assert.fail(),paymentReview:async r=>{assert.equal(r.url,origin+'/secure-admin/driver/shared-payment');return Response.json(await r.json())}});
 const req=payment=>new Request(base+'/api/driver/bookings/ride-a',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'paymentReview',payment})});
 assert.deepEqual(await(await host(req({action:'read'}),{})).json(),{action:'read',bookingId:'ride-a'});
 for(const action of ['square_begin','square_refund_submit','forged'])assert.equal((await host(req({action}),{})).status,400);
 assert.equal((await host(req({action:'read',bookingId:'other'}),{})).status,400);
});
test('actual completed venue import keeps reviewed source and discards caller identity headers',async()=>{
 const x=setup(),p='/api/admin/bookings/manual';
 const body={action:'historicalVenueImport',draft:{venueSponsorshipRequired:true,scheduledFor:null,tracking:false},sourceReference:'ACfixture-history',serviceDate:'2027-01-01',confirmedCompleted:true,sponsor:{accountId:'fixture-venue',manualRequesterPhone:'+14055550123',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:2250}};
 assert.equal((await x.request(p,'POST',{...body,confirmedCompleted:false})).status,400);
 assert.equal((await x.request(p,'POST',{...body,sourceReference:'bad'})).status,400);
 assert.equal((await x.request(p,'POST',{...body,riderId:'forged'})).status,400);
 assert.equal(x.calls.length,0);
 assert.equal((await x.request(p,'POST',body,{'Cf-Access-Jwt-Assertion':'forged'})).status,200);
 assert.deepEqual(x.calls[0].body,body);
 assert.equal(x.calls[0].headers['cf-access-jwt-assertion'],undefined);
});
