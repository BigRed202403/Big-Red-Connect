import test from 'node:test';import assert from 'node:assert/strict';import {sendPrivateBookingPush,checkPrivateBookingPush} from './private-booking-push-service.mjs';
const env={BRC_PRIVATE_BOOKING_PUSH_ENABLED:'true',ONESIGNAL_APP_ID_LIVE:'12345678-1234-4234-8234-123456789abc',ONESIGNAL_API_KEY_LIVE:'test-secret'};
const input={kind:'driver_request',recipient:'admin_driver_live',uuid:'12345678-1234-4234-8234-123456789abc'};
test('fixed private send rejects arbitrary aliases, text, disabled config and malformed retry IDs',async()=>{
 for(const v of [{...input,recipient:'rider-a'},{...input,message:'spoof'},{...input,uuid:'x'},{...input,kind:'rider_update'}])assert.equal(await sendPrivateBookingPush(env,v,()=>assert.fail()),'review');
 assert.equal(await sendPrivateBookingPush({...env,BRC_PRIVATE_BOOKING_PUSH_ENABLED:'false'},input,()=>assert.fail()),'review');
 const r=await sendPrivateBookingPush(env,input,async(u,o)=>{assert.equal(u,'https://api.onesignal.com/notifications?c=push');assert.equal(o.method,'POST');assert.equal(o.redirect,'manual');const b=JSON.parse(o.body);assert.equal(b.idempotency_key,input.uuid);assert.deepEqual(b.include_aliases,{external_id:['admin_driver_live']});assert.equal(b.contents.en,'New ride request. Open Command Center to review.');return Response.json({id:'accepted'})});assert.equal(r,'accepted');
 assert.equal(await sendPrivateBookingPush(env,input,async()=>new Response('',{status:429})),'pending');
 assert.equal(await sendPrivateBookingPush(env,input,async()=>Response.json({id:''})),'review');
});
test('owner check is fixed read-only and suppresses provider data',async()=>{
 const x=await checkPrivateBookingPush(env,async(u,o)=>{assert.equal(u,'https://api.onesignal.com/apps/'+env.ONESIGNAL_APP_ID_LIVE+'/users/by/external_id/admin_driver_live');assert.equal(o.method,'GET');assert.equal(o.redirect,'manual');return Response.json({identity:{external_id:'admin_driver_live',onesignal_id:'private'},subscriptions:[{type:'SafariPush',enabled:true,token:'private'},{type:'SMS',enabled:true},{type:'ChromePush',enabled:false}]})});
 assert.deepEqual(x,{status:'verified',enabledPushSubscriptions:1});assert.doesNotMatch(JSON.stringify(x),/private|test-secret/);
 assert.deepEqual(await checkPrivateBookingPush(env,async()=>new Response(null,{status:401})),{status:'credential_rejected',enabledPushSubscriptions:0});
});

test('regular status pushes only accept rider aliases and fixed text',async()=>{
 for(const [kind,phrase] of [['standard_accepted','confirmed'],['standard_declined','could not'],['standard_enroute','on the way'],['standard_arrived','arrived'],['standard_picked_up','in progress'],['standard_completed','complete'],['standard_cancelled','cancelled']]){
  assert.equal(await sendPrivateBookingPush(env,{...input,kind},()=>assert.fail()),'review');
  assert.equal(await sendPrivateBookingPush(env,{...input,kind,recipient:'rider-a'},async(u,o)=>{const body=JSON.parse(o.body);assert.ok(body.contents.en.includes(phrase));assert.deepEqual(body.include_aliases.external_id,['rider-a']);return Response.json({id:'accepted'})}),'accepted');
 }
});
