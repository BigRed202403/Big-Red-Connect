import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {createStandardBookingAdapter} from './standard-booking-adapter.mjs';
const now=Date.parse('2026-01-01T00:00:00Z'),min=60000,pickup=now+120*min;
const owner='rider-a',other='rider-b',driver={id:'owner@example.test',role:'owner'};
const point={address:'Example Place',name:null,placeId:null,lat:null,lng:null};
const draft={pickup:{...point,gate:'example'},dropoff:point,stops:[],scheduledFor:new Date(pickup).toISOString(),passengers:2,luggageCount:0,planBy:'pickup',paymentMethod:'cash',estimatedFare:20};
const window={startMs:pickup-15*min,endMs:pickup+60*min,bufferMs:5*min};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]};}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const lock=new BookingCoordinator({storage});let quotes=0;
 const adapter=createStandardBookingAdapter({coordinator:lock,profileStore:{get:async key=>JSON.stringify({riderId:key.slice(8),name:'Example Rider',phone:'4055550100',notifyPref:'both'})},resolveQuote:async()=>{quotes++;return {verified:true,estimateCents:2000,travelFeeCents:0,miles:5,minutes:20,extendedTrip:false,positioningMinutes:10,verifiedPoints:{pickup:{address:point.address,placeId:'p',lat:35,lng:-97},dropoff:{address:point.address,placeId:'d',lat:35.1,lng:-97},stops:[]}}},clock:()=>now});
 return {db,lock,adapter,quotes:()=>quotes,request:(o=owner,key='key',d=draft)=>adapter.requestOwned(o,key,d)};
}
test('secure standard booking uses canonical identity and server quote, replay is stable and private',async t=>{
 const {adapter,request,quotes,db}=fixture(t);
 const r=await request();assert.equal(r.status,'requested');assert.equal(quotes(),1);
 assert.deepEqual(await request(),r);assert.equal(quotes(),1);
 assert.deepEqual(await request(owner,'key',{...draft,passengers:4}),{status:'conflict'});
 assert.deepEqual(await request(owner,'different',{...draft,estimatedFare:1}),{status:'quote_changed',estimateCents:2000});assert.equal(quotes(),1);
 const another=await request(other,'key');assert.notEqual(another.id,r.id);
 const b=await adapter.readOwned(owner,r.id);assert.equal(b.rider.riderId,owner);assert.equal(b.rider.phone,'4055550100');assert.equal(b.pricing.estimate,20);
 assert.equal(await adapter.readOwned(other,r.id),null);
 assert.equal((await adapter.listOwned(owner)).length,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM booking_projection').get().n,0);
});
test('owner-only cancellation releases a confirmed standard slot in same transaction',async t=>{
 const {request,adapter,lock,db}=fixture(t);const {id}=await request();
 const accepted=await lock.transitionDriverStandard(driver,{id,status:'ACCEPTED',expectedRevision:1,commandId:'accept',window,fareCents:2000,paymentMethod:'cash'},now);
 assert.deepEqual(accepted,{status:'updated',revision:2});
 assert.deepEqual(await lock.transitionDriverStandard(driver,{id,status:'ACCEPTED',expectedRevision:1,commandId:'accept',fareCents:2000,paymentMethod:'cash'},now),accepted);
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,1);
 assert.deepEqual(await adapter.cancelOwned(other,id),{status:'not_found'});
 assert.equal(lock.execute({id,action:'standard_cancel',expectedRevision:1,commandId:'bypass'},now).ok,false);
 assert.equal((await adapter.readOwned(owner,id)).status,'ACCEPTED');
 assert.deepEqual(await lock.cancelOwnedStandard(owner,id,now),{status:'cancelled'});
 assert.deepEqual(await lock.cancelOwnedStandard(owner,id,now),{status:'cancelled'});
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,0);
 assert.equal((await adapter.readOwned(owner,id)).status,'CANCELLED');
 const projection=db.prepare('SELECT record FROM booking_projection WHERE id=?').get(id).record;
 assert.equal(projection.includes('Example Rider'),false);assert.equal(projection.includes('4055550100'),false);
});
test('standard acceptance and excursion approval share one conflict lock; failed acceptance rolls back',async t=>{
 const {request,lock,db}=fixture(t);const {id}=await request();
 const cmd=(i,a,r,input)=>lock.execute({id:i,action:a,expectedRevision:r,commandId:i+a,input},now);
 assert.equal(cmd('excursion','request',0,{pickupMs:pickup,durationMinutes:60,passengers:1,itinerary:{type:'private',pickup:'A',dropoff:'B',description:'Tour'}}).ok,true);
 assert.equal(cmd('excursion','approve',1,{repositionMinutes:15,bufferMinutes:15}).ok,true);
 const c={id,status:'ACCEPTED',expectedRevision:1,commandId:'accept',window};
 assert.deepEqual(await lock.transitionDriverStandard(driver,c,now),{status:'conflict'});
 assert.equal(lock.readDriverStandard(driver,id).booking.status,'REQUESTED');
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,1);
 assert.equal(cmd('excursion','cancel',2,{reason:'driver'}).ok,true);
 db.exec("CREATE TRIGGER fail_std BEFORE UPDATE ON standard_rider_records BEGIN SELECT RAISE(ABORT,'injected'); END");
 await assert.rejects(lock.transitionDriverStandard(driver,c,now));
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,0);
 assert.equal(lock.readDriverStandard(driver,id).revision,1);
 db.exec('DROP TRIGGER fail_std');
 assert.equal((await lock.transitionDriverStandard(driver,c,now)).status,'updated');
});
test('driver status progression and pickup cancellation protection',async t=>{
 const {request,lock}=fixture(t);const {id}=await request();
 const change=(status,rev,at,more={})=>lock.transitionDriverStandard(driver,{id,status,expectedRevision:rev,commandId:'step-'+rev,...more},at);
 assert.equal((await change('ACCEPTED',1,now,{window})).status,'updated');
 assert.equal((await change('ENROUTE',2,pickup)).status,'updated');
 assert.equal((await change('ARRIVED',3,pickup)).status,'updated');
 assert.equal((await change('PICKED_UP',4,pickup)).status,'updated');
 assert.equal((await lock.cancelOwnedStandard(owner,id,pickup)).status,'conflict');
 assert.equal((await lock.transitionDriverStandard({...driver,role:'driver'},{id,status:'ARRIVED',expectedRevision:5,commandId:'untrusted-reversal'},pickup)).status,'conflict');
 assert.equal((await change('ARRIVED',5,pickup)).status,'updated');
 assert.equal((await change('PICKED_UP',6,pickup)).status,'updated');
 assert.equal((await change('COMPLETED',7,pickup+20*min)).status,'updated');
 assert.equal(lock.readDriverStandard(driver,id).booking.status,'COMPLETED');
});
test('owner manual booking is durable and private until verified canonical ownership',async t=>{
 const {lock}=fixture(t),draftHash='a'.repeat(64),booking={id:'BR-manual-example',type:'ASAP',source:'MANUAL',status:'REQUESTED',createdAt:new Date(now).toISOString(),updatedAt:new Date(now).toISOString(),rider:{riderId:null,name:'Example',phone:'4055550100'},metrics:{minutes:20},metadata:{verifiedPositioningMinutes:10}};
 assert.deepEqual(lock.createManualStandard(driver,null,draftHash,booking),{status:'requested',id:booking.id});
 assert.deepEqual(lock.createManualStandard(driver,null,draftHash,booking),{status:'requested',id:booking.id});
 assert.deepEqual(lock.createManualStandard(driver,null,'b'.repeat(64),booking),{status:'conflict'});
 assert.equal(lock.readOwnedStandard(owner,booking.id),null);assert.equal(lock.readDriverStandard(driver,booking.id).booking.rider.riderId,null);
 const known={...booking,id:'BR-manual-reviewed',rider:{...booking.rider,riderId:owner}};assert.equal(lock.createManualStandard(driver,owner,draftHash,known).status,'requested');assert.equal(lock.readOwnedStandard(owner,known.id).id,known.id);
});

test('owner edit preserves verified identity and atomically reschedules only with checked window',async t=>{
 const {request,lock,db}=fixture(t);const {id}=await request();
 assert.equal((await lock.transitionDriverStandard(driver,{id,status:'ACCEPTED',expectedRevision:1,commandId:'accept-edit',window},now)).status,'updated');
 const old=lock.readDriverStandard(driver,id).booking;
 assert.equal(lock.editDriverStandard(driver,{id,expectedRevision:2,commandId:'bad-phone',changes:{rider:{...old.rider,phone:'4055559999'}}},now).status,'conflict');
 const changed={scheduledFor:new Date(pickup+60*min).toISOString()};
 assert.equal(lock.editDriverStandard(driver,{id,expectedRevision:2,commandId:'no-window',changes:changed},now).status,'conflict');
 const nextWindow={startMs:pickup+45*min,endMs:pickup+120*min,bufferMs:5*min};
 const edit={id,expectedRevision:2,commandId:'edit-ok',changes:changed,window:nextWindow};
 assert.equal(lock.editDriverStandard(driver,edit,now).status,'updated');
 assert.deepEqual(lock.editDriverStandard(driver,edit,now+1),{status:'updated',revision:3});
 assert.equal(db.prepare('SELECT start_ms FROM reservations WHERE id=?').get(id).start_ms,nextWindow.startMs);
 assert.equal(lock.readOwnedStandard(owner,id).scheduledFor,changed.scheduledFor);
});

test('owner active route amendments retain lock and historical edits do not rewrite fare',async t=>{
 const {request,lock,db}=fixture(t);const {id}=await request();
 const transition=(status,expectedRevision,at,extra={})=>lock.transitionDriverStandard(driver,{id,status,expectedRevision,commandId:'status-'+expectedRevision,...extra},at);
 assert.equal((await transition('ACCEPTED',1,now,{window})).status,'updated');
 assert.equal((await transition('ENROUTE',2,pickup)).status,'updated');
 const changes={dropoff:{...point,address:'Corrected destination'},metrics:{minutes:25,miles:6}};
 const edit={id,expectedRevision:3,commandId:'route-change',changes,window:{...window,endMs:window.endMs+min}};
 assert.equal(lock.editDriverStandard({...driver,role:'driver'},edit,pickup).status,'conflict');
 assert.equal(lock.editDriverStandard(driver,edit,pickup).status,'updated');
 assert.equal(db.prepare('SELECT end_ms FROM reservations WHERE id=?').get(id).end_ms,window.endMs+min);
 assert.equal((await transition('ACCEPTED',4,pickup)).status,'updated');
 assert.equal(db.prepare('SELECT state FROM reservations WHERE id=?').get(id).state,'confirmed');
 assert.equal((await transition('COMPLETED',5,pickup)).status,'updated');
 const prior=lock.readDriverStandard(driver,id).booking;
 assert.equal(lock.editDriverStandard(driver,{id,expectedRevision:6,commandId:'history',changes:{dropoff:{...point,address:'Historical correction'},pricing:{estimate:999}}},pickup).status,'updated');
 assert.deepEqual(lock.readDriverStandard(driver,id).booking.pricing,prior.pricing);
 assert.equal(db.prepare('SELECT state FROM reservations WHERE id=?').get(id),undefined);
});
test('unaccepted cancelled ordinary request can be reopened only by owner with verified conflict-free window',async t=>{
 const {request,lock,db}=fixture(t);const {id}=await request();
 assert.equal((await lock.transitionDriverStandard(driver,{id,status:'CANCELLED',expectedRevision:1,commandId:'cancel'},now)).status,'updated');
 const reopen={id,status:'ACCEPTED',expectedRevision:2,commandId:'reopen',window};
 assert.equal((await lock.transitionDriverStandard({...driver,role:'driver'},reopen,now)).status,'conflict');
 assert.equal((await lock.transitionDriverStandard(driver,reopen,now)).status,'updated');
 assert.equal(db.prepare('SELECT state FROM reservations WHERE id=?').get(id).state,'confirmed');
 assert.deepEqual(await lock.transitionDriverStandard(driver,reopen,now),{status:'updated',revision:3});
});
test('owner can correct unpaid fare and expected tender; existing payment evidence blocks changes',async t=>{
 const {request,lock,db}=fixture(t);const {id}=await request();
 assert.equal((await lock.transitionDriverStandard(driver,{id,status:'ACCEPTED',expectedRevision:1,commandId:'accept-terms',window,fareCents:2000,paymentMethod:'cash'},now)).status,'updated');
 const edit={id,expectedRevision:2,commandId:'terms',changes:{terms:{fareCents:2500,paymentMethod:'venmo'}}};
 assert.equal(lock.editDriverStandard(driver,edit,now).status,'updated');
 const canonical=()=>JSON.parse(db.prepare('SELECT record FROM booking_state WHERE id=?').get(id).record);
 assert.equal(canonical().fareCents,2500);assert.equal(canonical().paymentMethod,'venmo');assert.equal(lock.readDriverStandard(driver,id).booking.pricing.estimate,25);
 assert.equal(db.prepare('SELECT count(*) AS n FROM standard_owner_amendments').get().n,1);
 db.prepare('INSERT INTO payment_references VALUES (?,?)').run('mock-existing-receipt',id);
 assert.equal(lock.editDriverStandard(driver,{...edit,expectedRevision:3,commandId:'blocked',changes:{terms:{fareCents:1}}},now).status,'conflict');assert.equal(canonical().fareCents,2500);
});

test('booking phone correction can only use independently reviewed same canonical rider',async t=>{
 const {request,lock,adapter}=fixture(t),{id}=await request();
 const old=lock.readDriverStandard(driver,id).booking;
 const command={id,expectedRevision:1,commandId:'phone-correct',changes:{rider:{...old.rider,phone:'4055550111'}}};
 assert.equal(lock.editDriverStandard(driver,command,now).status,'conflict');
 assert.equal(lock.editDriverStandard(driver,command,now,other).status,'conflict');
 assert.equal(lock.editDriverStandard(driver,command,now,owner).status,'updated');
 assert.equal((await adapter.readOwned(owner,id)).rider.phone,'4055550111');assert.equal(await adapter.readOwned(other,id),null);
});


test('prospective coordinator denies over-capacity manual creation, amendments and acceptance of old pending records',async t=>{
 const {request,lock,db}=fixture(t);const {id}=await request();
 const initial=lock.readDriverStandard(driver,id).booking;
 const badManual={...initial,id:'capacity-new-manual',source:'MANUAL',status:'REQUESTED',rider:{...initial.rider,riderId:null,partySize:5}};
 assert.throws(()=>lock.createManualStandard(driver,null,'a'.repeat(64),badManual),/Invalid owner-assisted booking/);
 assert.deepEqual(lock.editDriverStandard(driver,{id,expectedRevision:1,commandId:'capacity-edit-denied',changes:{rider:{...initial.rider,partySize:5}}},now),{status:'conflict'});
 assert.equal(lock.readDriverStandard(driver,id).revision,1);
 // Existing over-capacity legacy data is not rewritten, but cannot reopen or accept.
 const legacy={...initial,rider:{...initial.rider,partySize:5}};
 db.prepare('UPDATE standard_rider_records SET record=? WHERE id=?').run(JSON.stringify(legacy),id);
 assert.deepEqual(await lock.transitionDriverStandard(driver,{id,status:'ACCEPTED',expectedRevision:1,commandId:'capacity-accept-denied',window,fareCents:2000,paymentMethod:'cash'},now),{status:'conflict'});
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,0);
 assert.equal(lock.readDriverStandard(driver,id).booking.rider.partySize,5);
 assert.deepEqual(lock.editDriverStandard(driver,{id,expectedRevision:1,commandId:'capacity-reduce',changes:{rider:{...legacy.rider,partySize:4}}},now),{status:'updated',revision:2});
 assert.deepEqual(await lock.transitionDriverStandard(driver,{id,status:'ACCEPTED',expectedRevision:2,commandId:'capacity-accept-four',window,fareCents:2000,paymentMethod:'cash'},now),{status:'updated',revision:3});
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,1);
});
