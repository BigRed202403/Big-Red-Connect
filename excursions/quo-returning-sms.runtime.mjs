import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {Miniflare} from 'miniflare';
import {FALLBACK_TEXT} from '../workers/quo-sms/sms-fallback.mjs';
import {RETURNING_TEXT,LEGACY_RETURNING_TEXT} from '../workers/quo-sms/sms-returning-fallback.mjs';
const statusFields=x=>({pending:x.pending,alarmScheduled:x.alarmScheduled,processing:x.processing,armed:x.armed});
const drainFields=x=>x.ok?{ok:x.ok,removed:x.removed,...statusFields(x)}:{ok:x.ok,reason:x.reason};
const inbox='PNsynthetic',business='+12025550123',phone='+12025550124';
for(const mode of ['disabled','enabled','acceptance-valid','acceptance-wrong','acceptance-offline','human-replied','availability-changed'])test('isolated real Quo Worker + SQLite claims; returning gate '+mode,async t=>{
 const enabled=['enabled','human-replied','availability-changed'].includes(mode),acceptance=mode.startsWith('acceptance-'),shouldSend=mode==='enabled'||mode==='acceptance-valid',shouldQueue=enabled||mode==='acceptance-valid';
 const now=Date.now(),event={inboxId:inbox,businessPhone:business,phone,riderId:null,id:'ACsynthetic',text:'I need a ride tonight',eventAt:now-1000};
 if(acceptance)event.text='I need a ride tonight BRC TEST '+'ab'.repeat(16);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode((mode==='acceptance-wrong'?'+12025550125':phone)+'\n'+event.text))),b=>b.toString(16).padStart(2,'0')).join('');
 const config=acceptance?JSON.stringify({digest,startsAt:now-60000,expiresAt:now+60000}):'';
 const inbound={id:event.id,phoneNumberId:inbox,direction:'incoming',status:'received',from:phone,to:[business],text:event.text,createdAt:new Date(event.eventAt).toISOString(),conversationId:'CNsynthetic',media:[]};
 const old={text:mode==='acceptance-valid'?LEGACY_RETURNING_TEXT:acceptance?FALLBACK_TEXT:'Previous owner reply',id:'ACold',phoneNumberId:inbox,direction:'outgoing',status:'delivered',from:business,to:[phone],createdAt:new Date(now-4*3600000).toISOString(),conversationId:'CNsynthetic',userId:'USowner'};
 let outboundDuringGrace=false;let hours={enabled:true,timezone:'America/Chicago',schedule:Object.fromEntries(['sunday','monday','tuesday','wednesday','thursday','friday','saturday'].map(d=>[d,null]))},sends=0,reads=0;
 const mf=new Miniflare({workers:[
 {name:'sms',modules:true,scriptPath:fileURLToPath(new URL('../workers/quo-sms/worker.js',import.meta.url)),compatibilityDate:'2025-11-29',bindings:{BRC_SMS_RETURNING_FALLBACK_ENABLED:String(enabled),BRC_SMS_RETURNING_TEST_CONFIG:config,BRC_SMS_FALLBACK_ENABLED:'true',BRC_SMS_SOLE_RESPONDER_VERIFIED:'true',BRC_SONA_RPC_ENABLED:'true',BRC_SONA_LIVE_ENABLED:'true',BRC_SONA_EXPIRY_READY:'true',BRC_SONA_PREFLIGHT_ENABLED:'true',QUO_INBOX_ID:inbox,QUO_API_KEY:'fake-api-key',BIGRED_ADMIN_SECRET:'fake-secret'},durableObjects:{SONA_AVAILABILITY:{className:'SonaAvailabilityState',useSQLite:true}},serviceBindings:{SONA_RESERVATION_LOOKUP:{name:'reservations',entrypoint:'Lookup'}},outboundService:async req=>{
  const u=new URL(req.url);assert.equal(u.origin,'https://api.quo.com');assert.equal(req.headers.get('Authorization'),'fake-api-key');
  if(u.pathname==='/phone-numbers/'+inbox){if(req.method==='PATCH')hours=(await req.json()).businessHours;return Response.json({data:{id:inbox,businessHours:hours}})}
  if(req.method==='POST'){assert.equal(u.pathname,'/messages');assert.deepEqual(await req.json(),{content:RETURNING_TEXT,from:inbox,to:[phone]});sends++;return new Response(null,{status:202})}
  reads++;if(u.pathname==='/messages/'+event.id)return Response.json({data:inbound});
  if(u.pathname==='/messages/ACsecond')return Response.json({data:{...inbound,id:'ACsecond',createdAt:new Date(event.eventAt+1).toISOString()}});
  if(u.pathname==='/messages')return Response.json({data:[outboundDuringGrace?{...old,createdAt:new Date().toISOString(),text:'Human reply during grace'}:old],nextCursor:null});
  if(u.pathname==='/users/USowner')return Response.json({data:{id:'USowner',role:'owner',email:'owner@example.com'}});
  return new Response(null,{status:404})
 }},
 {name:'reservations',modules:true,compatibilityDate:'2025-11-29',script:`import {WorkerEntrypoint} from 'cloudflare:workers';export class Lookup extends WorkerEntrypoint {protectedSmsReservation(){return false}}export default {fetch(){return new Response('private',{status:404})}}`}
 ]});t.after(()=>mf.dispose());
 const namespace=await mf.getDurableObjectNamespace('SONA_AVAILABILITY','sms');
 const stub=namespace.getByName(inbox),queue=namespace.getByName('returning-queue:'+inbox);
 const duty=mode==='acceptance-offline'?'offline':'online';const status=await stub.recordStatus({status:duty,mode:duty==='online'?'driving':null,eventAt:now});assert.equal(status.effectiveStatus,duty);assert.ok(['updated','unchanged'].includes(status.lastSync));
 const duplicate=mode==='acceptance-valid'?{...event,id:'ACsecond',eventAt:event.eventAt+1}:event;
 const results=await Promise.all([stub.handleOrdinarySms(event),stub.handleOrdinarySms(duplicate)]);
 if(shouldQueue){
  assert.deepEqual(results.sort(),['duplicate','queued']);assert.equal(sends,0);
  assert.deepEqual(statusFields(await queue.returningQueueStatus()),{pending:1,alarmScheduled:true,processing:false,armed:true});
  assert.deepEqual(drainFields(await queue.drainReturningQueue()),{ok:false,reason:'armed-or-processing'});
  if(mode==='human-replied')outboundDuringGrace=true;
  if(mode==='availability-changed')await stub.recordStatus({status:'offline',eventAt:Date.now()});
  const started=Date.now();
  // Real scheduled alarm, not an artificial immediate send.
  while(Date.now()-started<40000&&(shouldSend?sends===0:Date.now()-started<33000))await new Promise(r=>setTimeout(r,250));
  assert.equal(sends,shouldSend?1:0);assert.ok(reads>=4);
  if(shouldSend)assert.ok(Date.now()-started>=29000);
  let state=await queue.returningQueueStatus();
  for(let i=0;i<20&&state.processing;i++){await new Promise(r=>setTimeout(r,100));state=await queue.returningQueueStatus()}
  assert.deepEqual(statusFields(state),{pending:0,alarmScheduled:false,processing:false,armed:true});
 }
 else{const expected=mode==='acceptance-wrong'?'excluded':mode==='acceptance-offline'?'not-on-duty':'disabled';assert.deepEqual(results,[expected,expected]);assert.equal(sends,0);assert.equal(reads,0)}
 if(mode==='disabled'){
  const job={id:'ACdrainfixture',eventAt:Date.now(),businessPhone:business,riderId:null,epoch:'on-123',digest:'a'.repeat(64),recipient:'b'.repeat(64)};
  assert.equal(await queue.enqueueReturning(job),'excluded');
  assert.deepEqual(statusFields(await queue.returningQueueStatus()),{pending:0,alarmScheduled:false,processing:false,armed:false});
  assert.deepEqual(drainFields(await queue.drainReturningQueue()),{ok:true,removed:0,pending:0,alarmScheduled:false,processing:false,armed:false});
  assert.deepEqual(statusFields(await queue.returningQueueStatus()),{pending:0,alarmScheduled:false,processing:false,armed:false});
  assert.equal(sends,0);
 }
 assert.equal((await (await mf.getWorker('sms')).fetch('https://isolated.test/sms-returning')).status,405);
});
