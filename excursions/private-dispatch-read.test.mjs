import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createPrivateDispatchReadHost,lookupCanonicalBookings,venueBalancePreview} from './private-dispatch-read.mjs';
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

test('owner-scoped booking lookup finds exact historical and hourly records, preserves ASAP null time, and minimizes results',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const sql={exec(q,...args){return {toArray:()=>db.prepare(q).all(...args)}}};
 db.exec('CREATE TABLE standard_rider_records(id TEXT,rider_id TEXT,revision INTEGER,record TEXT); CREATE TABLE venue_payer_approvals(booking_id TEXT,approval TEXT); CREATE TABLE booking_state(id TEXT,revision INTEGER,record TEXT); CREATE TABLE excursion_owner_contact(booking_id TEXT,name TEXT,phone TEXT); CREATE TABLE booking_rider_owners(booking_id TEXT,rider_id TEXT)');
 const put=(id,phone,name,createdAt,scheduledFor=null)=>db.prepare('INSERT INTO standard_rider_records VALUES (?,?,?,?)').run(id,'unassigned',4,JSON.stringify({id,type:scheduledFor?'RESERVATION':'ASAP',status:'COMPLETED',createdAt,scheduledFor,rider:{name,phone,partySize:2},pickup:{address:'A'},dropoff:{address:'B'},metadata:{internalSecret:'not exposed'}}));
 put('fixture-a','4055550100','Fixture Person','2027-01-01T06:20:00.000Z');
 put('prior-day','4055550100','Fixture Person','2027-01-01T05:59:59.000Z');
 put('different','4055550199','Different Person','2027-01-01T07:00:00.000Z');
 const pickupMs=Date.parse('2027-01-01T13:00:00Z');db.prepare('INSERT INTO booking_state VALUES (?,?,?)').run('ex-fixture',2,JSON.stringify({id:'ex-fixture',kind:'excursion',status:'confirmed',pickupMs,passengers:3,itinerary:{pickup:'C',dropoff:'D'}}));db.prepare('INSERT INTO booking_rider_owners VALUES (?,?)').run('ex-fixture','rider-fixture');
 const found=lookupCanonicalBookings(sql,{phone:'4055550100',date:'2027-01-01'},'rider-fixture');
 assert.deepEqual(found.matches.map(x=>x.id),['ex-fixture','fixture-a']);assert.equal(found.matches[1].scheduledFor,null);assert.equal(found.matches[1].serviceDate,'2027-01-01');assert.equal(found.phoneIdentityVerified,true);assert.equal(JSON.stringify(found).includes('4055550100'),false);assert.equal(JSON.stringify(found).includes('not exposed'),false);
 const name=lookupCanonicalBookings(sql,{name:'Fixture',date:'2027-01-01',status:'completed'});assert.deepEqual(name.matches.map(x=>x.id),['fixture-a']);assert.equal(name.nameOnlyExcursionsLimited,true);
 assert.equal(lookupCanonicalBookings(sql,{limit:20}),null);assert.equal(lookupCanonicalBookings(sql,{phone:'x'}),null);assert.equal(lookupCanonicalBookings(sql,{name:'Fixture',limit:21}),null);
});
test('private scope lookup validates filters and venue query; no writes, duplicate params or arbitrary SQL',async()=>{
 const calls=[];
 const host=createPrivateDispatchReadHost({isReady:()=>true,list:()=>assert.fail(),read:()=>assert.fail(),excursions:()=>assert.fail(),lookup:async q=>{calls.push(q);return {status:'ok',matches:[]}},venueStatus:async q=>{calls.push(q);return {status:'ok',accounts:[]}}});
 const read=path=>host(new Request(base+path),{});
 assert.equal((await read('/api/driver/bookings?scope=lookup&name=Fixture&limit=5')).status,200);
 assert.equal((await read('/api/driver/bookings?scope=venueStatus&query=Fixture&periodStart=2026-12-28')).status,200);
 assert.equal((await read('/api/driver/bookings?scope=venueStatus&query=Fixture&provider=verify')).status,200);
 assert.equal((await read('/api/driver/bookings?scope=venueStatus&query=Fixture&provider=write')).status,400);
 for(const path of ['/api/driver/bookings?scope=lookup','/api/driver/bookings?scope=lookup&name=A','/api/driver/bookings?scope=lookup&name=Fixture&name=Other','/api/driver/bookings?scope=lookup&name=Fixture&sql=SELECT','/api/driver/bookings?scope=venueStatus&query=Fixture&periodStart=2026-12-29'])assert.equal((await read(path)).status,400);
 assert.deepEqual(calls,[{name:'Fixture',limit:5},{query:'Fixture',periodStart:'2026-12-28'},{query:'Fixture',provider:'verify'}]);
});
test('read-only venue balance distinguishes canonical unbilled total from provider-synced order and no invoice',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const sql={exec(q,...args){return {toArray:()=>db.prepare(q).all(...args)}}};
 db.exec('CREATE TABLE venue_receivables(account_id TEXT,period_start TEXT,state TEXT,record TEXT);CREATE TABLE venue_invoice_outbox(account_id TEXT,period_start TEXT,state TEXT,record TEXT)');
 const a={id:'fixture',customerId:'private-customer'},period='2026-12-28';
 for(const fare of [2250,2375])db.prepare('INSERT INTO venue_receivables VALUES (?,?,?,?)').run(a.id,period,'unbilled',JSON.stringify({fareCents:fare}));
 db.prepare('INSERT INTO venue_invoice_outbox VALUES (?,?,?,?)').run(a.id,period,'order_open',JSON.stringify({customerId:a.customerId,orderId:'private-order',syncedPlan:{totalCents:2375,lines:[{}]}}));
 const out=venueBalancePreview(sql,a,period);assert.deepEqual(out.totals,[{state:'unbilled',rideCount:2,totalCents:4625}]);assert.deepEqual(out.providerSync,{state:'order_open',syncedTotalCents:2375,syncedRideCount:1,orderExists:true,invoiceExists:false,pending:false,customerMatches:true});assert.equal(JSON.stringify(out).includes('private-customer'),false);
});
