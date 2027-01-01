import test from 'node:test';import assert from 'node:assert/strict';import {createStandardDriverBookingHost,createVerifiedStandardWindowResolver} from './secure-standard-driver-host.mjs';
const origin='https://example.test',url=origin+'/secure-admin/standard-bookings',now=Date.parse('2026-01-01T00:00:00Z'),m=60000;
const booking={id:'BR-secure-test',type:'RESERVATION',status:'REQUESTED',scheduledFor:new Date(now+60*m).toISOString(),metrics:{minutes:20},metadata:{planBy:'pickup',verifiedPositioningMinutes:10}};
const owner={id:'owner@example.test',role:'owner'};
function fixture(){
 const calls=[];
 const host=createStandardDriverBookingHost({origin,authenticate:async req=>req.headers.get('Cookie')==='valid'?owner:null,isReady:e=>e.enabled===true,clock:()=>now,resolveWindow:createVerifiedStandardWindowResolver({bufferMinutes:5}),coordinator:{
  readDriverStandard:async(a,id)=>{calls.push(['read',a,id]);return id===booking.id?{revision:1,booking}:null},
  listDriverStandard:async a=>{calls.push(['list',a]);return [{revision:1,booking}]},
  transitionDriverStandard:async(a,c)=>{calls.push(['transition',a,c]);return {status:'updated',revision:2}}
 }});
 const run=(p='',{source=origin,auth=true,body,enabled=true}={})=>host(new Request(url+p,{method:body?'POST':'GET',headers:{Origin:source,'Content-Type':'application/json',...(auth?{Cookie:'valid'}:{})},...(body?{body:JSON.stringify(body)}:{})}),{enabled});
 return {run,calls};
}
test('driver gateway denies disabled, anonymous, cross-origin and caller-selected window or role',async()=>{
 const {run,calls}=fixture(),cmd={status:'ACCEPTED',expectedRevision:1,commandId:'accept'};
 assert.equal((await run('',{enabled:false})).status,404);
 assert.equal((await run('',{auth:false})).status,401);
 assert.equal((await run('',{source:'https://other.test'})).status,404);
 assert.equal((await run('?id='+booking.id,{body:{...cmd,window:{startMs:0,endMs:1,bufferMs:0}}})).status,400);
 assert.equal((await run('?id='+booking.id,{body:{...cmd,role:'owner'}})).status,400);
 assert.deepEqual(calls,[]);
});
test('driver gateway uses authoritative schedule and role for acceptance',async()=>{
 const {run,calls}=fixture();assert.equal((await run()).status,200);
 const r=await run('?id='+booking.id,{body:{status:'ACCEPTED',expectedRevision:1,commandId:'accept'}});
 assert.equal(r.status,200);assert.deepEqual(calls.at(-1),['transition',owner,{id:booking.id,status:'ACCEPTED',expectedRevision:1,commandId:'accept',window:{startMs:now+50*m,endMs:now+85*m,bufferMs:5*m}}]);
});
test('drop-off planning derives pickup time and fails if pickup has passed',async()=>{
 const resolve=createVerifiedStandardWindowResolver({bufferMinutes:5});
 assert.deepEqual(await resolve({booking:{...booking,metadata:{...booking.metadata,planBy:'dropoff'}},now}),{startMs:now+30*m,endMs:now+65*m,bufferMs:5*m});
 await assert.rejects(resolve({booking:{...booking,metadata:{planBy:'pickup'}},now}));
 await assert.rejects(resolve({booking,now:now+61*m}));
});
test('owner-assisted immediate ride reserves positioning and passenger time from authoritative now',async()=>{
 const resolve=createVerifiedStandardWindowResolver({bufferMinutes:5});
 assert.deepEqual(await resolve({booking:{...booking,type:'ASAP',source:'MANUAL',scheduledFor:null},now}),{startMs:now,endMs:now+35*m,bufferMs:5*m});
 await assert.rejects(resolve({booking:{...booking,type:'ASAP',source:'RIDE_REQUEST'},now}));
});
test('pending assignment requires verified owner sponsor and does not resolve a window',async()=>{
 const {calls,run}=fixture(),p='?id='+booking.id;
 const sponsor={accountId:'test-venue',manualRequesterPhone:'+14055550100',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:2000};
 const body={status:'REQUESTED',commandId:'assign-1',expectedRevision:1,sponsor};
 assert.equal((await run(p,{body,auth:false})).status,401);
 for(const patch of [{sponsor:null},{sponsor:{...sponsor,requesterVerified:false}},{paymentMethod:'cash'},{bufferOverride:true}])assert.equal((await run(p,{body:{...body,...patch}})).status,400);
 assert.equal((await run(p,{body})).status,200);
 const c=calls.find(x=>x[0]==='transition')[2];assert.equal(c.status,'REQUESTED');assert.equal(c.window,undefined);assert.deepEqual(c.sponsor,sponsor);
});
