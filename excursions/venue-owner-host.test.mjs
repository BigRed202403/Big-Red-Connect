import test from 'node:test';import assert from 'node:assert/strict';
import {createVenueOwnerHost,venueOwnerPath,runVenueOwnerCommand} from './venue-owner-host.mjs';
import {createVenueSquareWebhook,venueSquareWebhookPath} from './venue-square-webhook.mjs';
const origin='https://example.test',actor={role:'owner',id:'owner'},env={EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_VENUE_BILLING_ENABLED:'true',BRC_VENUE_INTAKE_ENABLED:'true',EXCURSION_VENUE_ACCOUNTS:JSON.stringify({fixture:{active:true,customerId:'private-fixture'}})};
test('venue owner route requires owner and same origin; no client provider IDs',async()=>{
 const calls=[],make=a=>createVenueOwnerHost({origin,authenticate:async()=>a,listInquiries:async()=>[{venue_id:'fixture'}],dispatch:async(a,b)=>{calls.push(b);return {status:'ok'}}});
 const req=(body,from=origin)=>new Request(origin+venueOwnerPath,{method:body?'POST':'GET',headers:{Origin:from,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await make(actor)(req(),{})).status,404);
 assert.equal((await make({role:'rider',id:'rider'})(req(),env)).status,401);
 assert.equal((await make(actor)(req({action:'probe',accountId:'fixture'},'https://evil.test'),env)).status,404);
 assert.equal((await make(actor)(req({action:'probe',accountId:'fixture',customerId:'forged'}),env)).status,409);
 assert.equal((await make(actor)(req({action:'publish',accountId:'fixture',periodStart:'2026-12-28',invoiceId:'inv:fixture',expectedVersion:0,totalCents:1000,explicitPublish:false}),env)).status,409);
 assert.equal((await make(actor)(req(),env)).status,200);assert.deepEqual(calls,[{action:'list'}]);
});
test('read-only permission probe does not expose merchant/customer or assert write access; provider gate closed',async()=>{
 const calls=[],provider={verifyAccount:async id=>{calls.push(id);return {status:'read_verified',merchantId:'private',customerId:id}}},outbox={sync:()=>{throw Error('must not write')}};
 const args={env,actor,outbox,provider};
 assert.deepEqual(await runVenueOwnerCommand({...args,command:{action:'probe',accountId:'fixture'}}),{status:'read_verified',writeScopesVerified:false});
 assert.equal((await runVenueOwnerCommand({...args,command:{action:'sync',accountId:'fixture',periodStart:'2026-12-28'}})).status,'activation_pending');
 assert.deepEqual(calls,['private-fixture','private-fixture']);
});
test('Square webhook rejects forged signature, signed event forwards only references',async()=>{
 const secret='synthetic-key-123456789',url=origin+venueSquareWebhookPath,received=[],host=createVenueSquareWebhook({origin,secret,dispatch:async x=>{received.push(x);return {status:'paid'}}});
 const body=JSON.stringify({event_id:'event1',merchant_id:'merchant1',type:'invoice.payment_made',data:{id:'inv:fixture',object:{invoice:{id:'inv:fixture',amount:999}}}});
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']),signature=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(url+body)))));
 const req=(s,b=body)=>new Request(url,{method:'POST',headers:{'x-square-hmacsha256-signature':s},body:b});
 assert.equal((await host(req('bad'))).status,401);assert.equal((await host(req(signature,body+' '))).status,401);assert.equal(received.length,0);
 assert.equal((await host(req(signature))).status,204);assert.deepEqual(received,[{id:'event1',merchantId:'merchant1',invoiceId:'inv:fixture'}]);
});
