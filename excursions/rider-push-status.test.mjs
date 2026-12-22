import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkRiderPush} from './private-booking-push-service.mjs';
import {createRiderPushStatus} from './booking-notifications.mjs';
const env={BRC_PRIVATE_BOOKING_PUSH_ENABLED:'true',ONESIGNAL_API_KEY_LIVE:'mock-key',ONESIGNAL_APP_ID_LIVE:'00000000-0000-0000-0000-000000000000'};
test('private rider status uses verified alias, enabled push only, and safe failure',async()=>{
 const id='rider-example',make=(subscriptions,external_id=id)=>async(url,opts)=>{assert.match(url,/\/users\/by\/external_id\/rider-example$/);assert.equal(opts.method,'GET');return Response.json({identity:{external_id},subscriptions})};
 assert.equal(await checkRiderPush(env,id,make([{type:'SafariPush',enabled:true}])),'available');
 assert.equal(await checkRiderPush(env,id,make([{type:'SMS',enabled:true},{type:'ChromePush',enabled:false}])),'unavailable');
 assert.equal(await checkRiderPush(env,id,make([{type:'ChromePush'}])),'unknown');
 assert.equal(await checkRiderPush(env,id,make([{type:'ChromePush',enabled:true}],'rider-other')),'unknown');
 assert.equal(await checkRiderPush(env,id,async()=>new Response(null,{status:404})),'unavailable');
 for(const status of [403,429,503])assert.equal(await checkRiderPush(env,id,async()=>new Response(null,{status})),'unknown');
 assert.equal(await checkRiderPush(env,'admin_driver_live',()=>assert.fail('invalid alias must not query')),'unknown');
});
test('owner projection respects preferences, dedupes, expires and limits provider calls',async()=>{
 let now=0,calls=0;const status=createRiderPushStatus({clock:()=>now,loadProfile:async id=>({riderId:id,notifyPref:id==='rider-sms'?'sms':'push'}),lookup:async()=>{calls++;return 'available'}});
 const a=await status(['rider-a','rider-a','rider-sms',null]);assert.equal(a.get('rider-a'),'available');assert.equal(a.get('rider-sms'),'unavailable');assert.equal(a.get(null),'unavailable');assert.equal(calls,1);
 await status(['rider-a']);assert.equal(calls,1);now=301000;await status(['rider-a']);assert.equal(calls,2);
 const b=await status(Array.from({length:20},(_,i)=>'rider-x'+i));assert.equal([...b.values()].filter(v=>v==='available').length,4);
 const unknown=createRiderPushStatus({loadProfile:async()=>null,lookup:async()=>assert.fail('unverified profile')});assert.equal((await unknown(['rider-a'])).get('rider-a'),'unknown');
});
