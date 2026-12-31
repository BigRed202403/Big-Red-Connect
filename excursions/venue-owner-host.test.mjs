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
test('owner-only preflight permits an inactive account and refuses every mutation even with malformed flags',async()=>{
 const {venuePreflightEnabled}=await import('./venue-owner-host.mjs');
 const disabled={EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_VENUE_PREFLIGHT_ENABLED:'true',EXCURSION_VENUE_ACCOUNTS:JSON.stringify({fixture:{active:false,termsConfirmed:false,customerId:'private-fixture'}})};
 const calls=[],provider={verifyPermissions:async id=>{calls.push(id);return {status:'permissions_verified',readVerified:true,writeScopesVerified:true,missingScopes:[]}}};
 const dispatch=(actor,command)=>runVenueOwnerCommand({env:disabled,actor,command,provider,outbox:null});
 const host=createVenueOwnerHost({origin,authenticate:async()=>actor,listInquiries:()=>{throw Error('no ledger access')},dispatch});
 const req=body=>new Request(origin+venueOwnerPath,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal(venuePreflightEnabled(disabled),true);
 for(const key of ['EXCURSION_VENUE_BILLING_ENABLED','BRC_VENUE_INTAKE_ENABLED','EXCURSION_VENUE_BILLING_LIVE_ENABLED'])for(const value of ['true','yes'])assert.equal(venuePreflightEnabled({...disabled,[key]:value}),false);
 assert.equal((await host(req({action:'sync',accountId:'fixture',periodStart:'2026-12-28'}),disabled)).status,404);
 assert.equal((await host(req({action:'probe',accountId:'fixture',customerId:'attacker'}),disabled)).status,409);
 assert.equal((await host(req({action:'probe',accountId:'fixture'}),disabled)).status,200);assert.deepEqual(calls,['private-fixture']);
 assert.equal((await dispatch(actor,{action:'publish',accountId:'fixture'})).status,'unavailable');
});
test('Square introspection verifies actual merchant/scopes without creating any financial object',async()=>{
 const {createSquareVenueInvoices,venueRequiredSquareScopes}=await import('./square-venue-invoices.mjs');
 let scopes=[...venueRequiredSquareScopes],merchant='fixturemerchant';const calls=[];
 const fetcher=async(url,opt)=>{const p=new URL(url).pathname;calls.push([p,opt.method]);
  if(p==='/v2/locations/fixture-location')return Response.json({location:{id:'fixture-location',status:'ACTIVE',currency:'USD',merchant_id:'fixturemerchant'}});
  if(p==='/v2/customers/fixture-customer')return Response.json({customer:{id:'fixture-customer'}});
  if(p==='/oauth2/token/status')return Response.json({merchant_id:merchant,scopes});
  if(['/v2/orders/search','/v2/invoices','/v2/payments','/v2/disputes'].includes(p))return Response.json({});
  throw Error('unexpected mutation');
 };
 const provider=createSquareVenueInvoices({environment:'production',accessToken:'fixture-secret',locationId:'fixture-location',apiVersion:'2026-01-22',fetcher});
 assert.deepEqual(await provider.verifyPermissions('fixture-customer'),{status:'permissions_verified',readVerified:true,writeScopesVerified:true,missingScopes:[]});
 scopes=scopes.filter(s=>s!=='ORDERS_WRITE');assert.deepEqual((await provider.verifyPermissions('fixture-customer')).missingScopes,['ORDERS_WRITE']);
 merchant='wrong';await assert.rejects(provider.verifyPermissions('fixture-customer'));
 assert.equal(calls.filter(([p,m])=>m==='POST'&&!['/v2/orders/search','/oauth2/token/status'].includes(p)).length,0);
});

test('browser preflight is authenticated, read-only, no-store and hides customer IDs',async()=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_VENUE_PREFLIGHT_ENABLED:'true',EXCURSION_VENUE_ACCOUNTS:JSON.stringify({fixture:{active:false,termsConfirmed:false,customerId:'private-fixture'},active:{active:true,customerId:'private-active'},'<unsafe>':{active:false,termsConfirmed:false,customerId:'private-unsafe'}})};
 const host=a=>createVenueOwnerHost({origin,authenticate:async()=>a,listInquiries:()=>{throw Error('no ledger access')},dispatch:()=>{throw Error('no dispatch on GET')}});
 const req=new Request(origin+venueOwnerPath,{headers:{Accept:'text/html'}});
 assert.equal((await host(null)(req,env)).status,401);
 const r=await host(actor)(req,env),html=await r.text();
 assert.equal(r.status,200);assert.match(r.headers.get('Content-Type'),/text\/html/);
 assert.match(r.headers.get('Cache-Control'),/no-store/);assert.match(r.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
 assert.match(html,/<option value="fixture">fixture/);assert.doesNotMatch(html,/private-fixture|private-active|private-unsafe|<unsafe>/);
 assert.match(html,/Verify Square permissions/);assert.doesNotMatch(html,/action:'(?:sync|publish|reconcile)'/);
 const json=await host(actor)(new Request(origin+venueOwnerPath),env);assert.deepEqual(await json.json(),{status:'preflight_only'});
});

test('Square venue transport rejects redirects without forwarding credentials',async()=>{
 const {createSquareVenueInvoices}=await import('./square-venue-invoices.mjs');let calls=0;
 const provider=createSquareVenueInvoices({environment:'production',accessToken:'fixture-only',locationId:'fixture-location',apiVersion:'2026-01-22',fetcher:async(url,opt)=>{calls++;assert.equal(opt.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://example.invalid/'}})}});
 await assert.rejects(provider.verifyPermissions('fixture-customer'));assert.equal(calls,1);
});

test('manual billing gates are independent of disabled SMS intake',async()=>{
 const {venueOwnerEnabled,venueProviderEnabled}=await import('./venue-owner-host.mjs');
 const manual={...env,BRC_VENUE_INTAKE_ENABLED:'false',EXCURSION_VENUE_BILLING_LIVE_ENABLED:'true'};
 assert.equal(venueOwnerEnabled(manual),true);assert.equal(venueProviderEnabled(manual),true);
 for(const key of ['EXCURSION_ADMIN_ENABLED','EXCURSION_VENUE_BILLING_ENABLED','EXCURSION_VENUE_BILLING_LIVE_ENABLED'])assert.equal(venueProviderEnabled({...manual,[key]:'false'}),false);
 assert.equal(venueProviderEnabled({...manual,EXCURSION_ENVIRONMENT:'staging'}),false);
});
