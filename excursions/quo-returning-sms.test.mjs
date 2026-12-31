import test from 'node:test';
import assert from 'node:assert/strict';
import {handleReturningSms,RETURNING_TEXT,LEGACY_RETURNING_TEXT,explicitReturningRide,isReturningAcceptanceText,matchesReturningAcceptance,returningDiagnostic} from '../workers/quo-sms/sms-returning-fallback.mjs';
import {handleOffDutySms,FALLBACK_TEXT} from '../workers/quo-sms/sms-fallback.mjs';
import {createQuoSmsAdapter} from '../workers/quo-sms/sms-quo-adapter.mjs';
import {claimSms} from '../workers/quo-sms/sms-durable-claims.mjs';
import {AvailabilityCoordinator} from '../workers/quo-sms/availability-coordinator.mjs';
import {probeReturningSms} from '../workers/quo-sms/sms-returning-preflight.mjs';
import {handleSonaPreflight} from './quo-preflight.mjs';
const now=Date.parse('2026-12-31T18:00:00Z'), businessPhone='+12025550123',phone='+12025550124',inboxId='PNsynthetic',msg={id:'ACinbound',phone,text:'I need a ride tonight',eventAt:now-1000};
const online={routing:'on-duty',effectiveStatus:'online',verified:true,onDutyEpoch:'on-123'};
const offline={routing:'off-duty',effectiveStatus:'offline',offDutyEpoch:'offline-1'};
const digest='a'.repeat(64);
function setup(overrides={}){
 const sent=[];const options={event:msg,enabled:true,now:()=>now,getDuty:async()=>online,hasProtectedReservation:async()=>false,returningThreadEvidence:async()=>true,getRecentOutbound:async()=>false,recipientKey:async()=>digest,claimOnce:async()=>true,send:async message=>sent.push(message),...overrides};
 return {options,sent};
}
test('returning fallback only accepts clear requests, never RED, private prefix, personal or followup',()=>{
 for(const text of ['RED','PONY I need a ride','hey how are you','I need a ride for our confirmed reservation','STOP','I need a ride but am already booked','Thanks for the ride','I need a ride receipt','Can I get a ride code?'])assert.equal(explicitReturningRide(text),false,text);
 for(const text of ['I need a ride tonight','Can we book a ride?','Hey, I need a ride','Pickup tomorrow','We want an excursion'])assert.equal(explicitReturningRide(text),true,text);
});
test('on-duty fallback sends exact non-confirmation only for verified prior engagement',async()=>{
 const {options,sent}=setup();assert.equal(await handleReturningSms(options),'sent');assert.deepEqual(sent,[{to:phone,text:RETURNING_TEXT}]);
 assert.match(RETURNING_TEXT,/not confirmed/);
 assert.match(RETURNING_TEXT,/missing ride details:\nPickup location:\nDestination:\nPassenger count:\nPickup date\/time:/);
 assert.match(RETURNING_TEXT,/Dan will review.*Dan confirms/);
 assert.doesNotMatch(RETURNING_TEXT,/\bRed (will|confirms)/);
 for(const [key,value,expected] of [['enabled',false,'disabled'],['getDuty',async()=>offline,'not-on-duty'],['getDuty',async()=>({...online,verified:false}),'not-on-duty'],['returningThreadEvidence',async()=>false,'unverified-thread'],['hasProtectedReservation',async()=>null,'protected'],['getRecentOutbound',async()=>true,'recent-or-unknown'],['getRecentOutbound',async()=>null,'recent-or-unknown'],['claimOnce',async()=>false,'duplicate']]){
  const x=setup({[key]:value});assert.equal(await handleReturningSms(x.options),expected,key);assert.equal(x.sent.length,0);
 }
});
test('availability and reservation changes at final check prevent send; uncertain send never repeats claim',async()=>{
 let calls=0;const x=setup({getDuty:async()=>++calls===3?offline:online});assert.equal(await handleReturningSms(x.options),'duty-changed');assert.equal(x.sent.length,0);
 calls=0;const y=setup({hasProtectedReservation:async()=>++calls===2?true:false});assert.equal(await handleReturningSms(y.options),'protected');assert.equal(y.sent.length,0);
 let claimed=false;const z=setup({claimOnce:async()=>{if(claimed)return false;claimed=true;return true},send:async()=>{throw Error('uncertain')}});
 assert.equal(await handleReturningSms(z.options),'unavailable');assert.equal(await handleReturningSms(z.options),'duplicate');
});
function provider(overrides={}){
 const inbound={id:msg.id,phoneNumberId:inboxId,direction:'incoming',status:'received',from:phone,to:[businessPhone],text:msg.text,createdAt:new Date(msg.eventAt).toISOString(),conversationId:'CNthread',media:[],...overrides.inbound};
 const old={text:'Previous owner reply',id:'ACold',phoneNumberId:inboxId,direction:'outgoing',status:'delivered',from:businessPhone,to:[phone],createdAt:new Date(now-4*3600000).toISOString(),conversationId:'CNthread',userId:'USowner',...overrides.old};
 const user={id:'USowner',role:'owner',email:'owner@example.com',...overrides.user};const calls=[];
 const adapter=createQuoSmsAdapter({apiKey:'synthetic',inboxId,businessPhone,now:()=>now,reportSend:overrides.reportSend??(()=>{}),fetcher:async(url,opts)=>{
  calls.push({url,method:opts.method??'GET',redirect:opts.redirect});const u=new URL(url);
  if(opts.method==='POST'){if(overrides.sendError)throw overrides.sendError;return new Response(null,{status:overrides.sendStatus??202});}
  if(u.pathname==='/messages/'+msg.id)return Response.json({data:inbound});
  if(u.pathname==='/messages')return Response.json(overrides.outbox??{data:[old],nextCursor:null});
  if(u.pathname==='/users/USowner')return Response.json({data:user});
  return new Response(null,{status:404});
 }});
 return {adapter,calls};
}
test('provider proofs establish exact existing thread, verified owner and prior message not recent; no sends in proof',async()=>{
 const p=provider();assert.equal(await p.adapter.returningThreadEvidence(msg),true);assert.equal(await p.adapter.getRecentOutbound(phone,msg.eventAt),false);
 const automated=provider({old:{text:FALLBACK_TEXT,userId:null}});assert.equal(await automated.adapter.returningThreadEvidence(msg),false);assert.equal(await automated.adapter.returningThreadEvidence(msg,{ownerAcceptance:true}),true);
 for(const text of [RETURNING_TEXT,LEGACY_RETURNING_TEXT]){
  const prior=provider({old:{text,userId:'USowner'}});assert.equal(await prior.adapter.returningThreadEvidence(msg),false);assert.equal(await prior.adapter.returningThreadEvidence(msg,{ownerAcceptance:true}),true);
 }
 assert.ok(p.calls.every(c=>c.method==='GET'&&c.redirect==='manual'));assert.ok(p.calls.some(c=>c.url.includes('direction=outgoing')));
 for(const opt of [{inbound:{conversationId:'CNnew'}},{old:{direction:'incoming'}},{old:{status:'failed'}},{old:{createdAt:new Date(now-1000).toISOString()}},{old:{userId:'USsona'}},{user:{role:'member'}},{inbound:{media:[{}]}},{outbox:{data:[],nextCursor:null}},{outbox:{data:[],nextCursor:'uncertain'}}]){
  const x=provider(opt);assert.notEqual(await x.adapter.returningThreadEvidence(msg),true,JSON.stringify(opt));
 }
});
test('existing off-duty response and provider adapter content restriction remain intact',async()=>{
 const p=provider();await p.adapter.send({to:phone,text:FALLBACK_TEXT});await p.adapter.send({to:phone,text:RETURNING_TEXT});await assert.rejects(p.adapter.send({to:phone,text:'arbitrary'}));await assert.rejects(p.adapter.send({to:phone,text:LEGACY_RETURNING_TEXT}));
 const sent=[];assert.equal(await handleOffDutySms({event:{...msg,text:'RED'},enabled:true,soleResponderVerified:true,now:()=>now,getDuty:async()=>offline,hasProtectedReservation:async()=>false,claimOnce:async()=>true,send:async x=>sent.push(x),recipientKey:async()=>digest,getRecentOutbound:async()=>false}),'sent');assert.equal(sent[0].text,FALLBACK_TEXT);
});
test('persistent on/off claims never send same event twice and do not overwrite off-duty history',async()=>{
 const data=new Map(),storage={get:k=>data.get(k),put:(k,v)=>data.set(k,structuredClone(v))};
 assert.equal(await claimSms(storage,{key:digest,epoch:'off1',eventId:'ACone'},'off1',now),true);
 assert.equal(await claimSms(storage,{key:digest,epoch:'on-123',eventId:'ACone'},'on-123',now,'on-duty'),false);
 assert.equal(await claimSms(storage,{key:digest,epoch:'on-123',eventId:'ACtwo'},'on-123',now,'on-duty'),false);
 assert.equal(await claimSms(storage,{key:'b'.repeat(64),epoch:'on-123',eventId:'ACtwo'},'on-123',now,'on-duty'),true);
 assert.equal(await claimSms(storage,{key:'b'.repeat(64),epoch:'off2',eventId:'ACtwo'},'off2',now),false);
 assert.equal(await claimSms(storage,{key:'b'.repeat(64),epoch:'on-123',eventId:'ACthree'},'on-123',now,'on-duty'),false);
});
test('owner-only real-schema diagnostic reports only allowlisted statuses, never message content',async()=>{
 const incoming={id:'ACinbound',phoneNumberId:inboxId,direction:'incoming',status:'received',from:phone,to:[businessPhone],text:'private message',createdAt:new Date(now).toISOString(),conversationId:'CNthread',media:[]};
 const outgoing={id:'ACoutbound',phoneNumberId:inboxId,direction:'outgoing',status:'sent',from:businessPhone,to:[phone],conversationId:'CNthread',userId:'USowner'};
 const fetcher=async (url,opts)=>{assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');const u=new URL(url);if(u.pathname==='/messages')return Response.json({data:[u.searchParams.get('direction')==='outgoing'?outgoing:incoming],nextCursor:null});if(u.pathname==='/messages/ACinbound')return Response.json({data:incoming});if(u.pathname==='/users/USowner')return Response.json({data:{id:'USowner',role:'owner',email:'owner@example.com'}});throw Error('unexpected')};
 assert.equal(await probeReturningSms({apiKey:'synthetic',inboxId,fetcher}),'verified');
 const request=new Request('https://example.test/secure-admin/sona-preflight'),env={BRC_SONA_PREFLIGHT_ENABLED:'true',SONA_AVAILABILITY_RPC:{preflight:async()=>({status:'verified',businessHoursEnabled:true,timezone:'America/Chicago',closedDays:7,returningSchema:'verified',returningEnabled:false,private:incoming})}};
 assert.equal((await handleSonaPreflight({request,identity:null,env})).status,404);
 const result=await handleSonaPreflight({request,identity:{email:'owner@example.com'},env});assert.deepEqual(await result.json(),{status:'verified',businessHoursEnabled:true,timezone:'America/Chicago',closedDays:7,returningSchema:'verified',returningEnabled:false});
});
test('coordinator only enables verified online shift, serializes claims and suppresses after cutoff',async()=>{
 let t=now;const data=new Map(),storage={get:k=>data.get(k),put:(k,v)=>data.set(k,structuredClone(v)),setAlarm:async()=>{},deleteAlarm:async()=>{}};
 const c=new AvailabilityCoordinator({storage,now:()=>t,sync:async()=>({status:'updated'})});
 await c.recordStatus({status:'online',mode:'driving',eventAt:t});const duty=await c.smsDuty();assert.equal(duty.verified,true);assert.match(duty.onDutyEpoch,/^on-/);
 const input={key:digest,epoch:duty.onDutyEpoch,eventId:'ACunique'};assert.deepEqual(await Promise.all([c.smsClaim(input),c.smsClaim(input)]),[true,false]);
 t=Date.parse('2027-01-01T10:00:00Z');assert.equal((await c.smsDuty()).onDutyEpoch,null);assert.equal(await c.smsClaim({...input,eventId:'ACnext'}),false);
});

test('owner acceptance challenge is private, exact, and time-bounded',async()=>{
 const text='I need a ride tonight BRC TEST '+'ab'.repeat(16),event={...msg,text};
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(phone+'\n'+text));
 const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 const config={digest,startsAt:now-60000,expiresAt:now+60000};
 assert.equal(isReturningAcceptanceText(text),true);
 assert.equal(isReturningAcceptanceText(msg.text),false);
 assert.equal(await matchesReturningAcceptance(event,JSON.stringify(config),()=>now),true);
 for(const bad of [{...event,phone:'+12025550125'},{...event,text:text+'!'},{...event,eventAt:now-61000}])
  assert.equal(await matchesReturningAcceptance(bad,JSON.stringify(config),()=>now),false);
 for(const bad of [null,'invalid',JSON.stringify({...config,expiresAt:now}),JSON.stringify({...config,startsAt:now+1}),JSON.stringify({...config,expiresAt:now+900000})])
  assert.equal(await matchesReturningAcceptance(event,bad,()=>now),false);
});


test('delayed SMS diagnostics disclose only allowlisted stage and outcome, never arbitrary job data or error',()=>{
 assert.deepEqual(returningDiagnostic('claim','duplicate'),['claim','duplicate']);
 assert.deepEqual(returningDiagnostic('provider-send','unavailable'),['provider-send','unavailable']);
 assert.deepEqual(returningDiagnostic('outbound-recent','recent-or-unknown'),['outbound-recent','recent-or-unknown']);
 assert.deepEqual(returningDiagnostic('secret message',new Error('private phone')),['unknown','unknown']);
 assert.deepEqual(returningDiagnostic({id:'sensitive'},'customer text'),['unknown','unknown']);
});


test('returning provider diagnostics distinguish HTTP response and transport without exposing data or retrying',async()=>{
 for(const [opt,category,status] of [
  [{sendStatus:202},'accepted',202],
  [{sendStatus:402},'http-rejected',402],
  [{sendStatus:403},'http-rejected',403],
  [{sendStatus:429},'http-rejected',429],
  [{sendError:new Error('private payload')},'transport','none'],
  [{sendError:new DOMException('private timeout','AbortError')},'abort','none']
 ]){
  const logged=[],p=provider({...opt,reportSend:(...args)=>logged.push(args)});
  const promise=p.adapter.send({to:phone,text:RETURNING_TEXT});
  if(opt.sendStatus===202)await promise;else await assert.rejects(promise);
  assert.deepEqual(logged,[['brc-returning-provider-send-status',category,status]]);
  assert.equal(p.calls.filter(c=>c.method==='POST').length,1);
 }
 const logged=[],p=provider({reportSend:(...args)=>logged.push(args)});
 await p.adapter.send({to:phone,text:FALLBACK_TEXT});assert.deepEqual(logged,[]);
 await assert.rejects(p.adapter.send({to:businessPhone,text:RETURNING_TEXT}));
 assert.deepEqual(logged,[['brc-returning-provider-send-status','invalid-arguments','none']]);
 assert.equal(p.calls.length,1);
 const failedLogger=provider({reportSend:()=>{throw Error('logger failed')}});
 await failedLogger.adapter.send({to:phone,text:RETURNING_TEXT});
});
