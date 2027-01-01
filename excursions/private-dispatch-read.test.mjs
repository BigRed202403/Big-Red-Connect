import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateDispatchReadHost} from './private-dispatch-read.mjs';
const base='https://bigred-bookings.bigredtransportation.workers.dev';
const row={revision:3,booking:{id:'BR-test-1',type:'RESERVATION',status:'REQUESTED',scheduledFor:'2030-01-01T12:00:00.000Z',pickup:{address:'Example A',placeId:'internal'},dropoff:{address:'Example B'},stops:[],rider:{name:'Test',phone:'5550100000',riderId:'rider-hidden',partySize:2},metrics:{miles:5,minutes:20},pricing:{estimate:20},metadata:{planBy:'dropoff',notes:'Test note',privateSecret:'not exposed'}}};
const closed={...row,booking:{...row.booking,id:'BR-closed',status:'COMPLETED'}};
function setup({rows=[row,closed],board={bookings:[]},ready=true}={}){
 let calls=0;const host=createPrivateDispatchReadHost({isReady:()=>ready,list:async()=>{calls++;return rows},read:async id=>{calls++;return rows.find(r=>r.booking.id===id)},excursions:async()=>{calls++;return board}});
 return {request:(path,method='GET')=>host(new Request(base+path,{method}),{}),calls:()=>calls};
}
test('private active list omits closed records and normalizes dropoff schedule',async()=>{
 const s=setup();const r=await s.request('/api/driver/bookings?scope=active');assert.equal(r.status,200);const data=await r.json();assert.equal(data.length,1);assert.equal(data[0].scheduledFor,'2030-01-01T11:40:00.000Z');assert.equal(data[0].revision,3);assert.equal(data[0].rider.riderId,undefined);assert.equal(data[0].metadata.privateSecret,undefined);assert.equal(data[0].pickup.placeId,undefined);
});
test('exact-ID private read preserves requested time and permits minimized history for owner corrections',async()=>{
 const s=setup();const r=await s.request('/api/bookings/BR-test-1');assert.equal(r.status,200);assert.equal((await r.json()).booking.scheduledFor,row.booking.scheduledFor);const history=await s.request('/api/bookings/BR-closed');assert.equal(history.status,200);const data=await history.json();assert.equal(data.booking.status,'COMPLETED');assert.equal(data.booking.rider.riderId,undefined);assert.equal(data.booking.metadata.privateSecret,undefined);
});
test('private dispatch read denies writes and wrong scope before storage',async()=>{
 const s=setup();assert.equal((await s.request('/api/admin/bookings/manual','POST')).status,405);assert.equal((await s.request('/api/driver/bookings/BR-test-1','PUT')).status,405);assert.equal((await s.request('/api/driver/bookings?scope=all')).status,400);assert.equal((await s.request('/api/bookings/BR-test-1?extra=1')).status,404);assert.equal(s.calls(),0);
});
test('not ready, excursions, invalid status, in-flight and unscheduled rides never return a false clear',async()=>{
 assert.equal((await setup({ready:false}).request('/api/driver/bookings?scope=active')).status,404);
 assert.equal((await setup({board:{bookings:[{id:'excursion'}]}}).request('/api/driver/bookings?scope=active')).status,409);
 for(const patch of [{status:'UNKNOWN'},{status:'PICKED_UP'},{type:'ASAP',scheduledFor:null},{metadata:{}}]){
  assert.equal((await setup({rows:[{...row,booking:{...row.booking,...patch}}]}).request('/api/driver/bookings?scope=active')).status,503);
 }
 assert.equal((await setup({rows:Array(200).fill(row)}).request('/api/driver/bookings?scope=active')).status,409);
});
test('malformed provider results fail closed and do not expose errors',async()=>{
 for(const setupOptions of [{rows:null},{board:null}])assert.equal((await setup(setupOptions).request('/api/driver/bookings?scope=active')).status,503);
});

const asap={...row,booking:{...row.booking,id:'BR-asap',source:'MANUAL',type:'ASAP',scheduledFor:null}};
test('owner display lists ASAP/in-flight with review marker; default conflict query still fails closed',async()=>{
 const s=setup({rows:[asap,{...row,booking:{...row.booking,status:'PICKED_UP'}}]});
 const r=await s.request('/api/driver/bookings?scope=active&view=owner');assert.equal(r.status,200);const result=await r.json();assert.equal(result.length,2);assert.ok(result.every(x=>x.conflictReviewRequired===true));assert.equal(result[0].rider.riderId,undefined);assert.equal((await s.request('/api/driver/bookings?scope=active')).status,503);
});
test('only exact requested owner ASAP can be excluded; other active unsafe rides, excursions, unknown or duplicate IDs fail closed',async()=>{
 const query='/api/driver/bookings?scope=active&excludeRequestedBookingId=BR-asap';
 const s=setup({rows:[asap,row]});const r=await s.request(query);assert.equal(r.status,200);assert.deepEqual((await r.json()).map(x=>x.id),['BR-test-1']);
 for(const rows of [[row],[{...asap,booking:{...asap.booking,status:'ACCEPTED'}}],[{...asap,booking:{...asap.booking,source:'RIDE_REQUEST'}}],[asap,asap]])assert.equal((await setup({rows}).request(query)).status,409);
 assert.equal((await setup({rows:[asap,{...asap,booking:{...asap.booking,id:'BR-other'}}]}).request(query)).status,503);
 assert.equal((await setup({rows:[asap],board:{bookings:[{}]}}).request(query)).status,409);
 assert.equal((await s.request(query+'&view=owner')).status,400);
});

test('exact private excursion read falls back only from an absent standard ID',async()=>{
 const view={id:'excursion-a',revision:4,status:'requested',pickupMs:Date.parse('2030-01-01T12:00:00Z'),itinerary:{pickup:'A',dropoff:'B'}};
 const host=createPrivateDispatchReadHost({isReady:()=>true,list:async()=>[],read:async()=>null,readExcursion:async id=>id===view.id?view:null,excursions:async()=>({bookings:[view]})});
 const response=await host(new Request(base+'/api/bookings/excursion-a'),{});
 assert.deepEqual(await response.json(),{booking:{...view,type:'EXCURSION'},revision:4});
 assert.equal((await host(new Request(base+'/api/bookings/other'),{})).status,404);
 assert.equal((await host(new Request(base+'/api/driver/bookings?scope=active'),{})).status,409);
});

test('protected conflict inventory includes committed standard rides, exact excursion slots, and denies missing slots',async()=>{
 const accepted={...row,booking:{...row.booking,status:'ACCEPTED'}},slot={id:accepted.booking.id,kind:'standard',state:'confirmed',startMs:100,endMs:200};
 const excursion={id:'excursion-a',kind:'excursion',state:'hold',startMs:300,endMs:500,pickup:'X',dropoff:'Y',pickupMs:320,durationMinutes:120};
 const make=slots=>createPrivateDispatchReadHost({isReady:()=>true,list:async()=>[accepted],read:async()=>null,slots:async()=>slots,excursions:async()=>({bookings:[]})});
 const req=new Request(base+'/api/driver/bookings?scope=protected');
 const result=await(await make([slot,excursion])(req,{})).json();assert.deepEqual(result.protectedSlots,[slot,excursion]);assert.equal(result.committed[0].id,slot.id);assert.deepEqual(result.pending,[]);
 assert.equal((await make([excursion])(req,{})).status,503);
});
