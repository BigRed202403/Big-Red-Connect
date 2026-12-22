import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingNotifications,oneSignalSender} from './booking-notifications.mjs';
import {BookingCoordinator} from './booking-coordinator.mjs';
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_NOTIFICATIONS_ENABLED:'true',EXCURSION_NOTIFICATIONS_READY:'true',EXCURSION_ONESIGNAL_APP_ID:'example-app',EXCURSION_ONESIGNAL_API_KEY:'example-key'};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 return {db,storage,queue:new BookingNotifications(storage),rows:()=>db.prepare('SELECT * FROM booking_notifications ORDER BY event_key').all()};
}
test('notification retries preserve identifier and exclude booking details; provider acceptance is not delivery',async t=>{
 const {queue,rows}=fixture(t);let now=1000000;const calls=[];
 queue.enqueue('private-booking-id','admin_driver_live','driver_request',now);
 queue.enqueue('private-booking-id','admin_driver_live','driver_request',now);
 const send=oneSignalSender(env,async(url,init)=>{calls.push(JSON.parse(init.body));return new Response(JSON.stringify({id:'provider-id'}),{status:calls.length===1?500:200})});
 const drain=()=>queue.drain({send,canPush:async()=>true,clock:()=>now});
 await drain();assert.equal(rows()[0].state,'pending');await drain();assert.equal(calls.length,1);
 now+=120000;await drain();assert.equal(rows()[0].state,'accepted');assert.equal(calls.length,2);
 assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].include_aliases.external_id[0],'admin_driver_live');assert.doesNotMatch(JSON.stringify(calls[0]),/private-booking-id|phone|address/);
});
test('honors present push consent, rejects invalid aliases and expires stale notices',async t=>{
 const {queue,rows}=fixture(t);const now=2000000;let sent=0;
 queue.enqueue('a','rider-a','rider_update',now);queue.enqueue('b','rider-b','rider_update',now-16*60000);queue.enqueue('c','4055550100','rider_update',now);
 await queue.drain({send:async()=>{sent++;return 'accepted'},canPush:async()=>false,clock:()=>now});
 assert.equal(sent,0);assert.deepEqual(rows().map(r=>r.state),['suppressed','expired']);
});
test('provider fails closed without release gates or acceptance ID',async()=>{
 let calls=0;const fetcher=async()=>{calls++;return Response.json({id:''})};
 assert.equal(await oneSignalSender({...env,EXCURSION_NOTIFICATIONS_ENABLED:'false'},fetcher)({},'x'),'review');assert.equal(calls,0);
 assert.equal(await oneSignalSender(env,fetcher)({},'x'),'review');assert.equal(calls,1);
});
test('standard notifications are written once in the booking transaction and cancelled rider alert is driver-only',async t=>{
 const {db,storage,rows}=fixture(t);const lock=new BookingCoordinator({storage},env);
 const b={id:'standard-a',rider:{riderId:'rider-a',phone:'4055550100'},status:'REQUESTED',type:'RESERVATION'};
 const h='a'.repeat(64);
 assert.equal(lock.createOwnedStandard('rider-a','key',h,b).status,'requested');
 assert.equal(lock.createOwnedStandard('rider-a','key',h,b).status,'requested');
 assert.equal(rows().length,1);
 assert.equal((await lock.cancelOwnedStandard('rider-b','standard-a')).status,'not_found');assert.equal(rows().length,1);
 assert.equal((await lock.cancelOwnedStandard('rider-a','standard-a')).status,'cancelled');
 assert.equal((await lock.cancelOwnedStandard('rider-a','standard-a')).status,'cancelled');
 assert.equal(rows().length,3);assert.equal(rows().filter(r=>r.kind==='driver_cancel').length,1);
 assert.doesNotMatch(JSON.stringify(rows()),/4055550100/);assert.equal(db.prepare('SELECT count(*) AS n FROM booking_projection').get().n,0);
});

test('owner board reports only aggregate notification states; rider board excludes diagnostics',t=>{
 const {storage,queue}=fixture(t);const lock=new BookingCoordinator({storage},env);const now=2000000;
 queue.enqueue('private-identifier','rider-a','rider_update',now);
 const board=lock.readOperationalBoard({role:'owner',id:'owner'},now);
 assert.deepEqual(board.notificationSummary,{pending:1,accepted:0,review:0,expired:0,suppressed:0});
 assert.doesNotMatch(JSON.stringify(board.notificationSummary),/rider-a|private-identifier/);
 assert.equal(lock.readOperationalBoard({role:'rider',id:'rider-a'},now),null);
 assert.equal(lock.readOwnedExcursions({role:'rider',id:'rider-a'},now).notificationSummary,undefined);
});

test('private notification binding receives only the fixed kind, recipient and retry UUID',async()=>{
 const calls=[],row={kind:'driver_request',recipient:'admin_driver_live',uuid:'12345678-1234-4234-8234-123456789abc',event_key:'private-booking',phone:'private'};
 const e={...env,PRIVATE_BOOKING_PUSH:{send:async input=>{calls.push(input);return 'accepted'}}};
 assert.equal(await oneSignalSender(e,()=>assert.fail('duplicate provider call'))(row,'ignored'),'accepted');
 assert.deepEqual(calls,[{kind:row.kind,recipient:row.recipient,uuid:row.uuid}]);
 assert.equal(await oneSignalSender({...e,EXCURSION_NOTIFICATIONS_ENABLED:'false'},()=>assert.fail())(row,'ignored'),'review');assert.equal(calls.length,1);
});

test('owner cancellation queues rider notice once and exposes only owner-side cancellation diagnostics',async t=>{
 const {storage,rows}=fixture(t),lock=new BookingCoordinator({storage},env),now=2000000,owner={role:'owner',id:'owner'},rider={role:'rider',id:'rider-a'};
 const input={pickupMs:now+7200000,durationMinutes:60,passengers:1,itinerary:{type:'neighborhood',pickup:'A',dropoff:'A',description:'Lights'},acknowledged:true};
 assert.equal(lock.executeGeneralRiderRequest({id:'tour',action:'request',commandId:'request-tour',expectedRevision:0,input},rider,now).ok,true);
 const cancel={id:'tour',commandId:'cancel-tour',expectedRevision:1};
 assert.equal(lock.executeExcursionCancellation(cancel,owner,now+1).ok,true);
 assert.equal(lock.executeExcursionCancellation(cancel,owner,now+2).ok,true);
 assert.equal(rows().filter(r=>r.kind==='rider_update').length,1);
 const notices=lock.readOperationalBoard(owner,now+2).cancellationNotices;
 assert.deepEqual(notices,[{bookingId:'tour',recipient:'rider',state:'pending',createdMs:now+1}]);
 assert.equal(lock.readOwnedExcursions(rider,now+2).cancellationNotices,undefined);
 await lock.notices.drain({send:async r=>{assert.equal(r.kind,'driver_request');return 'accepted'},canPush:async()=>false,clock:()=>now+3});
 assert.equal(lock.readOperationalBoard(owner,now+3).cancellationNotices[0].state,'suppressed');
});

test('regular ride status updates are transactional, status specific and consent gated',async t=>{
 const {storage,rows}=fixture(t),lock=new BookingCoordinator({storage},env),at=Date.now(),owner={role:'owner',id:'owner'},rider='rider-a';
 const b={id:'regular-test',rider:{riderId:rider},status:'REQUESTED',type:'RESERVATION'};
 assert.equal(lock.createOwnedStandard(rider,'key','a'.repeat(64),b).status,'requested');
 const accept={id:b.id,status:'ACCEPTED',expectedRevision:1,commandId:'accept',window:{startMs:at+60000,endMs:at+3600000,bufferMs:0}};
 assert.equal((await lock.transitionDriverStandard(owner,accept,at)).status,'updated');
 assert.equal((await lock.transitionDriverStandard(owner,accept,at)).status,'updated');
 for(const [idx,status] of ['ENROUTE','ARRIVED','PICKED_UP','COMPLETED'].entries()){
  assert.equal((await lock.transitionDriverStandard(owner,{id:b.id,status,expectedRevision:idx+2,commandId:'next-'+idx},at+60000+idx+1)).status,'updated');
 }
 assert.deepEqual(rows().filter(x=>x.recipient===rider).map(x=>x.kind),['standard_accepted','standard_enroute','standard_arrived','standard_picked_up','standard_completed']);
 const sent=[];await lock.notices.drain({clock:()=>at+60010,canPush:async id=>id===rider,send:async row=>{sent.push(row.kind);return 'accepted'}});
 assert.equal(sent.filter(x=>x.startsWith('standard_')).length,5);
 assert.equal(lock.readOperationalBoard(owner,at+60010).standardNotices.length,5);
 assert.equal(lock.readOwnedExcursions({role:'rider',id:rider},at+60010).standardNotices,undefined);
});
