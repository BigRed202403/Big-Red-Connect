import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {fileURLToPath} from 'node:url';import {Miniflare} from 'miniflare';
import {CONFIG_GROUPS} from './production-config.mjs';
const meta=JSON.parse(await readFile(new URL('./production-worker-upload.json',import.meta.url),'utf8')),origin='https://isolated-production.example';
function fixture(t,patch={},grouped=false){
 const bindings={...Object.fromEntries(meta.bindings.filter(b=>b.type==='plain_text').map(b=>[b.name,b.text])),EXCURSION_RIDER_ORIGIN:origin,EXCURSION_IDENTITY_ADMIN_ORIGIN:origin,...patch};
 if(grouped){for(const [name,keys] of Object.entries(CONFIG_GROUPS)){const values=Object.fromEntries(keys.map(key=>[key,bindings[key]??'false']));for(const key of keys)delete bindings[key];bindings[name]=JSON.stringify(values)}if(grouped==='invalid')delete bindings.BRC_DIAGNOSTIC_CONFIG;}
 const durableObjects=Object.fromEntries(meta.bindings.filter(b=>b.type==='durable_object_namespace').map(b=>[b.name,{className:b.class_name,useSQLite:true}]));
 const mf=new Miniflare({modules:true,scriptPath:fileURLToPath(new URL('./'+meta.main_module,import.meta.url)),compatibilityDate:meta.compatibility_date,bindings,durableObjects});t.after(()=>mf.dispose());return mf;
}
for(const grouped of [false,true])test('production runtime template defaults deny, binds only new private SQLite classes, and has zero route budget (grouped='+grouped+')',async t=>{
 const mf=fixture(t,{},grouped);
 const vars=Object.fromEntries(meta.bindings.filter(b=>b.type==='plain_text').map(b=>[b.name,b.text]));
 for(const gate of ['EXCURSION_NEW_RIDER_ENROLLMENT_ENABLED','EXCURSION_MIGRATION_EXECUTE_ENABLED','EXCURSION_MIGRATION_ENABLED','EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED','EXCURSION_STANDARD_SETTLEMENT_ENABLED','EXCURSION_STANDARD_SETTLEMENT_READY','EXCURSION_NOTIFICATIONS_ENABLED','EXCURSION_NOTIFICATIONS_READY','EXCURSION_GENERAL_REQUEST_ENABLED','EXCURSION_OWNER_REVIEW_READY','EXCURSION_LIVE_PAYMENTS_READY','EXCURSION_LIVE_PAYMENT_ENABLED','EXCURSION_LIVE_REFUNDS_ENABLED','EXCURSION_STANDARD_MIGRATION_ENABLED','EXCURSION_STANDARD_DRIVER_READY','EXCURSION_STANDARD_MANUAL_READY','EXCURSION_STANDARD_FALLBACK_READY','EXCURSION_PRIVATE_DISPATCH_READ_ENABLED','EXCURSION_PRIVATE_DISPATCH_WRITE_ENABLED','EXCURSION_MANUAL_OWNER_ENABLED','EXCURSION_MANUAL_OWNER_READY'])assert.equal(vars[gate],'false');
 assert.equal(vars.EXCURSION_ROUTE_DAILY_CAP,'0');assert.equal(vars.EXCURSION_ROUTE_RIDER_DAILY_CAP,'0');
 assert.equal(meta.bindings.some(b=>b.script_name||b.namespace_id||b.type==='secret_text'),false);
 assert.deepEqual(meta.bindings.filter(b=>b.type==='service').map(b=>({name:b.name,service:b.service})),[{name:'DRIVER_LOCATION',service:'location-reader'}]);
 for(const path of ['/secure-rider/login','/secure-rider/profile','/secure-rider/bookings','/secure-rider/excursions','/secure-rider/excursions/quote','/secure-rider/excursions/request','/secure-rider/excursions/payment','/secure-admin/excursions/manual','/secure-admin/excursions/pickup-travel','/secure-admin/excursions/review','/secure-admin/excursions/cancel','/secure-admin/excursions/refunds','/secure-rider/excursions/cancel','/secure-admin/standard-bookings','/secure-admin/standard-bookings/manual','/secure-admin/standard-bookings/edit','/secure-admin/command-center','/secure-admin/driver','/secure-admin/driver/payment','/secure-admin/driver/settlement','/secure-admin/driver/checkout','/secure-admin/migration','/secure-rider/standard-payment/checkout','/secure-admin/excursions/board','/webhooks/quo/inbound-verification','/finance','/owned-rider-payment'])assert.equal((await mf.dispatchFetch(origin+path)).status,404);
 const lock=(await mf.getDurableObjectNamespace('RESERVATION_LOCK')).getByName('BIG_RED');
 assert.equal((await lock.fetch('https://private.invalid/finance')).status,404);
 await assert.rejects(async()=>lock.readOwnedStandard('rider-a','id'));
 await assert.rejects(async()=>lock.findManualExcursion({role:'owner',id:'forged'},'excursion-manual-'+'a'.repeat(64),'b'.repeat(64)));
 const pickupDenied=await lock.estimatePickupTravel({role:'owner',id:'forged'},'id');assert.equal(await pickupDenied.minutes,null);
 await assert.rejects(async()=>lock.executeOwnerExcursionReview({role:'owner',id:'forged'},{}));
 await assert.rejects(async()=>lock.importLegacyStandardSnapshot({role:'owner',id:'forged'},{}));
 await assert.rejects(async()=>lock.runRefundMaintenance({role:'owner',id:'forged'}));
 const denied=await lock.runOwnedHostedPayment({role:'rider',id:'rider-a'},{bookingId:'id',purpose:'reservation',action:'open'});assert.equal(await denied.status,'unavailable');
});
for(const grouped of [false,true])test('production runtime never releases rider page if prerequisites missing (grouped='+grouped+')',async t=>{
 const mf=fixture(t,{EXCURSION_RIDER_PAGES_READY:'true'},grouped);
 const res=await mf.dispatchFetch(origin+'/rider/rider.html');assert.equal(res.status,503);assert.doesNotMatch(await res.text(),/__brcSecurePageRelease/);
});



test('private named routing RPC preserves public handler and uses fixed synthetic provider',async t=>{
 const service=await readFile(new URL('./private-routing-service.mjs',import.meta.url),'utf8');
 const entry=(await readFile(new URL('./private-routing-entrypoint.mjs',import.meta.url),'utf8')).replace("import {computePrivateRoute,privateRoutingConfigured} from './private-routing-service.mjs';","");
 let calls=0;
 const mf=new Miniflare({workers:[
  {name:'candidate',modules:true,compatibilityDate:'2025-01-01',script:`export default {async fetch(req,env){const path=new URL(req.url).pathname;try{if(path==='/status')return Response.json(await env.ROUTING.status());if(path==='/route')return Response.json(await env.ROUTING.computeRoute('excursion',{origin:{location:{latLng:{latitude:35,longitude:-97}}},destination:{address:'Example pickup'}}));await env.ROUTING.computeRoute('invalid',{});return new Response(null,{status:500})}catch(e){return new Response(String(e),{status:403})}}}`,serviceBindings:{ROUTING:{name:'gateway',entrypoint:'PrivateRouting'},PUBLIC_GATEWAY:'gateway'}},
  {name:'gateway',modules:true,compatibilityDate:'2025-01-01',script:service+'\n'+entry+'\nexport default {fetch(){return new Response("unchanged public handler")}};',bindings:{BRC_PRIVATE_ROUTING_ENABLED:'true',GOOGLE_MAPS_SERVER_KEY:'synthetic-secret'},outboundService:async req=>{calls++;assert.equal(req.url,'https://routes.googleapis.com/directions/v2:computeRoutes');assert.equal(req.headers.get('X-Goog-Api-Key'),'synthetic-secret');assert.equal(req.headers.get('X-Goog-FieldMask'),'routes.duration,routes.legs.endLocation,geocodingResults.destination');return Response.json({routes:[{}]})}}
 ]});t.after(()=>mf.dispose());
 const status=await mf.dispatchFetch(origin+'/status');const statusBody=await status.text();assert.equal(status.status,200,statusBody);assert.deepEqual(JSON.parse(statusBody),{configured:true});assert.equal(calls,0);
 assert.equal((await mf.dispatchFetch(origin+'/invalid')).status,403);assert.equal(calls,0);
 const route=await mf.dispatchFetch(origin+'/route');const routeBody=await route.text();assert.equal(route.status,200,routeBody+' (mock calls '+calls+')');assert.deepEqual(JSON.parse(routeBody),{routes:[{}]});assert.equal(calls,1);
 const publicGateway=await mf.getWorker('gateway');assert.equal(await (await publicGateway.fetch(origin+'/route')).text(),'unchanged public handler');assert.equal(calls,1);
});

test('private booking push named RPC remains separate from public gateway and checks owner and rider aliases or sends fixed notice',async t=>{
 const service=await readFile(new URL('./private-booking-push-service.mjs',import.meta.url),'utf8');
 const entry=(await readFile(new URL('./private-booking-push-entrypoint.mjs',import.meta.url),'utf8')).replace("import {privateBookingPushConfigured,sendPrivateBookingPush,checkPrivateBookingPush,checkRiderPush} from './private-booking-push-service.mjs';","");
 let reads=0,sends=0;const observed=[];
 const mf=new Miniflare({workers:[
  {name:'candidate',modules:true,compatibilityDate:'2025-01-01',script:`export default {async fetch(req,env){const p=new URL(req.url).pathname;if(p==='/check')return Response.json(await env.PUSH.checkOwner());if(p==='/rider')return Response.json(await env.PUSH.checkRider('rider-a'));return Response.json(await env.PUSH.send({kind:'driver_request',recipient:p==='/send'?'admin_driver_live':'rider-a',uuid:'12345678-1234-4234-8234-123456789abc'}))}}`,serviceBindings:{PUSH:{name:'gateway',entrypoint:'PrivateBookingPush'}}},
  {name:'gateway',modules:true,compatibilityDate:'2025-01-01',script:service+'\n'+entry+'\nexport default {fetch(){return new Response("unchanged public handler")}};',bindings:{BRC_PRIVATE_BOOKING_PUSH_ENABLED:'true',ONESIGNAL_APP_ID_LIVE:'12345678-1234-4234-8234-123456789abc',ONESIGNAL_API_KEY_LIVE:'synthetic-secret'},outboundService:async req=>{observed.push({method:req.method,url:req.url,authorization:req.headers.get('Authorization')});if(req.method==='GET'){reads++;const rider=req.url.endsWith('/rider-a');return Response.json({identity:{external_id:rider?'rider-a':'admin_driver_live'},subscriptions:rider?[{type:'SafariPush',enabled:true}]:[]})}sends++;return Response.json({id:'accepted'})}}
 ]});t.after(()=>mf.dispose());
 const check=await mf.dispatchFetch(origin+'/check');assert.deepEqual(await check.json(),{status:'verified',enabledPushSubscriptions:0},JSON.stringify(observed));assert.equal(reads,1);assert.equal(observed[0].authorization,'Key synthetic-secret');assert.match(observed[0].url,/\/users\/by\/external_id\/admin_driver_live$/);assert.equal(sends,0);
 assert.equal(await (await mf.dispatchFetch(origin+'/invalid')).json(),'review');assert.equal(sends,0);
 assert.equal(await (await mf.dispatchFetch(origin+'/send')).json(),'accepted');assert.equal(sends,1);assert.equal(observed[1].url,'https://api.onesignal.com/notifications?c=push');assert.equal(observed[1].authorization,'Key synthetic-secret');
 assert.equal(await (await mf.dispatchFetch(origin+'/rider')).json(),'available',JSON.stringify(observed));assert.equal(reads,2);assert.equal(sends,1);assert.match(observed[2].url,/\/users\/by\/external_id\/rider-a$/);
 const gateway=await mf.getWorker('gateway');assert.equal(await (await gateway.fetch(origin+'/send')).text(),'unchanged public handler');assert.equal(sends,1);
});

test('private dispatch named service is isolated and legacy writes remain denied',async t=>{
 const service=await readFile(new URL('./private-dispatch-read.mjs',import.meta.url),'utf8');
 const mf=new Miniflare({workers:[
 {name:'gateway',modules:true,compatibilityDate:'2025-01-01',script:`export default {fetch(req,env){return env.READ.fetch('https://bigred-bookings.bigredtransportation.workers.dev'+new URL(req.url).pathname+new URL(req.url).search,{method:req.method})}}`,serviceBindings:{READ:{name:'candidate',entrypoint:'PrivateDispatchReads'}}},
 {name:'candidate',modules:true,compatibilityDate:'2025-01-01',script:service+`\nimport {WorkerEntrypoint} from 'cloudflare:workers';export class PrivateDispatchReads extends WorkerEntrypoint {fetch(req){return createPrivateDispatchReadHost({isReady:()=>true,list:async()=>[],read:async()=>null,excursions:async()=>({bookings:[]})})(req,{})}}export default {fetch(){return new Response('not found',{status:404})}}`}
 ]});t.after(()=>mf.dispose());
 const list=await mf.dispatchFetch(origin+'/api/driver/bookings?scope=active');assert.equal(list.status,200);assert.deepEqual(await list.json(),[]);
 assert.equal((await mf.dispatchFetch(origin+'/api/admin/bookings/manual',{method:'POST'})).status,405);
 const candidate=await mf.getWorker('candidate');assert.equal((await candidate.fetch(origin+'/api/driver/bookings?scope=active')).status,404);
});

test('private write binding is isolated from the public fetch and read entrypoint',async t=>{
 const service=await readFile(new URL('./private-dispatch-write.mjs',import.meta.url),'utf8');
 const mf=new Miniflare({workers:[
 {name:'gateway',modules:true,compatibilityDate:'2025-01-01',script:`export default {fetch(req,env){return env.WRITE.fetch('https://bigred-bookings.bigredtransportation.workers.dev'+new URL(req.url).pathname,{method:req.method,headers:{'Content-Type':'application/json'},body:req.body})}}`,serviceBindings:{WRITE:{name:'candidate',entrypoint:'PrivateDispatchWrites'}}},
 {name:'candidate',modules:true,compatibilityDate:'2025-01-01',script:service+`\nimport {WorkerEntrypoint} from 'cloudflare:workers';export class PrivateDispatchWrites extends WorkerEntrypoint {fetch(req){const h=async r=>Response.json(await r.json());return createPrivateDispatchWriteHost({origin:'https://trusted.example',isReady:()=>true,manual:h,transition:h,edit:h})(req,{})}}export class PrivateDispatchReads extends WorkerEntrypoint {fetch(){return new Response('read only',{status:405})}}export default {fetch(){return new Response('not found',{status:404})}}`}
 ]});t.after(()=>mf.dispose());
 const cmd={action:'transition',expectedRevision:3,commandId:'test-retry',status:'ACCEPTED'};
 const r=await mf.dispatchFetch(origin+'/api/driver/bookings/ride-1',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(cmd)});assert.equal(r.status,200);assert.deepEqual(await r.json(),{expectedRevision:3,commandId:'test-retry',status:'ACCEPTED'});
 const candidate=await mf.getWorker('candidate');assert.equal((await candidate.fetch(origin+'/api/driver/bookings/ride-1',{method:'PUT',body:JSON.stringify(cmd)})).status,404);
});

 test('partial grouped configuration fails closed in actual isolated Worker runtime',async t=>{
 const mf=fixture(t,{},'invalid');const res=await mf.dispatchFetch(origin+'/secure-rider/profile');assert.equal(res.status,503);assert.deepEqual(await res.json(),{error:'service unavailable'});
 const lock=(await mf.getDurableObjectNamespace('RESERVATION_LOCK')).getByName('BIG_RED');await assert.rejects(async()=>lock.readOwnedStandard('rider-a','id'));
 });

test('venue endpoints fail closed on actual production runtime with activation absent',async t=>{
 const mf=fixture(t,{EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true'});
 for(const route of ['/secure-admin/standard-bookings/venue-billing','/webhooks/square/venue-billing']){
  const r=await mf.dispatchFetch(origin+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','x-square-hmacsha256-signature':'forged'},body:'{}'});
  assert.equal(r.status,404);
 }
});

test('signed Square preflight uses actual Worker, no activation or provider call',async t=>{
 const secret='fixture-only-preflight-key-1234',path='/webhooks/square/venue-billing',url=origin+path;
 const mf=fixture(t,{EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_VENUE_PREFLIGHT_ENABLED:'true',EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY:secret});
 const body=JSON.stringify({event_id:'fixture-event',merchant_id:'fixture-merchant',type:'invoice.payment_made',data:{id:'inv:fixture',object:{invoice:{id:'inv:fixture'}}}});
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(url+body))).toString('base64');
 const send=(sig,text=body)=>mf.dispatchFetch(url,{method:'POST',headers:{'x-square-hmacsha256-signature':sig},body:text});
 assert.equal((await send('forged')).status,401);
 assert.equal((await send(signature,body+' ')).status,401);
 assert.equal((await send(signature)).status,204);
 assert.equal((await send(signature)).status,204);
 assert.equal((await mf.dispatchFetch(url)).status,404);
});
