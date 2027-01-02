import test from 'node:test';import assert from 'node:assert/strict';import {createSecureDriverBookingClient} from './secure-driver-booking-client.mjs';
test('secure driver client unwraps booking revisions and preserves command on retry',async()=>{
 let attempt=0,seen=[];const client=createSecureDriverBookingClient({randomId:()=> 'unique',fetcher:async(url,o)=>{assert.match(url,/^\/secure-admin\/standard-bookings/);if(!o.method)return Response.json({bookings:[{revision:2,booking:{id:'a',status:'REQUESTED'}},{revision:3,booking:{id:'b',status:'COMPLETED'}}]});seen.push(JSON.parse(o.body));if(++attempt===1)throw Error('disconnected');return Response.json({ok:true,revision:3})}});
 assert.deepEqual(await client.list(),[{id:'a',status:'REQUESTED'}]);
 await assert.rejects(client.update('a','ACCEPTED'));await client.update('a','ACCEPTED');assert.deepEqual(seen,[{status:'ACCEPTED',expectedRevision:2,commandId:'unique'},{status:'ACCEPTED',expectedRevision:2,commandId:'unique'}]);
 await assert.rejects(client.update('unknown','ACCEPTED'));assert.equal((await client.list('all')).length,2);
});
test('secure dispatch failure cannot fall back to legacy or pretend empty dispatch',async()=>{
 let count=0;const client=createSecureDriverBookingClient({fetcher:async(url)=>{count++;assert.equal(url,'/secure-admin/standard-bookings');return new Response('',{status:503})}});await assert.rejects(client.list());assert.equal(count,1);
});

test('payment client submits only booking identity and financial revision, not a fare or receipt',async()=>{
 const view={bookingId:'a',rideKind:'standard',revision:6,status:'balance_due',paymentMethod:'cash',recordedOutstandingCents:2000};const calls=[];
 const c=createSecureDriverBookingClient({fetcher:async(url,o)=>{calls.push([url,o.body?JSON.parse(o.body):null]);return Response.json(o.method?{ok:true,revision:7}:view)}});
 assert.deepEqual(await c.payment('a'),view);
 await assert.rejects(c.settle('a',view,false));await c.settle('a',view,true);
 assert.deepEqual(calls,[['/secure-admin/driver/payment?id=a',null],['/secure-admin/driver/settlement',{id:'a',expectedRevision:6,action:'record_received',confirmedReceived:true}]]);
});
test('manual acceptance explicitly selects tender without overriding rider preference',async()=>{
 const {chooseAcceptanceTender}=await import('./secure-driver-booking-client.mjs');
 assert.equal(chooseAcceptanceTender({status:'REQUESTED',metadata:{paymentPreference:'card'}},'ACCEPTED',()=>assert.fail()),undefined);
 assert.equal(chooseAcceptanceTender({status:'REQUESTED',metadata:{}},'ACCEPTED',()=> 'Cash App'),'cash_app');
 assert.throws(()=>chooseAcceptanceTender({status:'REQUESTED',metadata:{}},'ACCEPTED',()=>null));
});

test('manual quote client propagates only allowlisted response codes on matching status',async()=>{
 const cases=[
 ['QUOTE_ROUTE_BUDGET',503,/Daily routing allowance reached/],
 ['QUOTE_PENDING',503,/still being processed/],
 ['QUOTE_ROUTE_VERIFICATION',503,/exact pickup/],
 ['PASSENGER_CAPACITY_EXCEEDED',400,/Maximum four/],
 ['QUOTE_CACHE_READ_UNAVAILABLE',503,/temporarily unavailable/],
 ['QUOTE_CACHE_WRITE_UNAVAILABLE',503,/temporarily unavailable/],
 ['QUOTE_ROUTE_RESPONSE',503,/temporarily unavailable/],
 ['QUOTE_ROUTE_UNAVAILABLE',503,/temporarily unavailable/],
 ['QUOTE_PRICING_UNAVAILABLE',503,/temporarily unavailable/],
 ['QUOTE_LEASE_EXPIRED',503,/estimate expired/],
 ['UNKNOWN_PRIVATE_SECRET',503,/Check trip details/],
 ['__proto__',503,/Check trip details/],
 ['QUOTE_ROUTE_BUDGET',401,/Check trip details/],
 ['PASSENGER_CAPACITY_EXCEEDED',503,/Check trip details/]
 ];
 for(const [code,status,expected] of cases){
  let calls=0;
  const c=createSecureDriverBookingClient({fetcher:async(url,options)=>{
   calls++;assert.equal(url,'/secure-admin/standard-bookings/manual');assert.equal(options.credentials,'same-origin');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
   return Response.json({error:'SECRET_RAW_SERVER_BODY',code},{status});
  }});
  await assert.rejects(c.manual({action:'quote',draft:{}}),e=>{
   assert.match(c.quoteFailureMessage(e),expected);assert.doesNotMatch(c.quoteFailureMessage(e),/SECRET|__proto__/);return true
  });
  assert.equal(calls,1,'never auto retry or fallback');
  await assert.rejects(c.manual({action:'create',draft:{}}),e=>e.code===undefined&&e.message==='Manual dispatch unavailable');
  assert.equal(calls,2,'create does not retry');
 }
});

test('both actual pinned secure manual quote controls display safe actionable error and preserve draft',async()=>{
 const {releasePages}=await import('./production-static-page-content.mjs');
 const {runInNewContext}=await import('node:vm');
 const draft={pickup:'A',dropoff:'B',passengers:4,notes:'unsaved'};
 for(const [path,fn,next,makeDraft,present,field] of [
  ['/command-center.html','estimateSecureManual','createSecureManual','secureManualDraft','presentSecureManualQuote',true],
  ['/admin-driver.html','estimateSecureManualFallback','createSecureManualFallback','secureManualFallbackDraft','presentSecureFallbackQuote',false]
 ]){
  const page=releasePages[path], i=page.indexOf('async function '+fn+'(){'),j=page.indexOf('async function '+next+'(){');
  assert.ok(i>=0&&j>i);
  const source=page.slice(i,j), input=Object.freeze({...draft});
  for(const [response,want] of [
   [()=>Response.json({error:'private provider response',code:'QUOTE_ROUTE_BUDGET'},{status:503}),/Daily routing allowance reached/],
   [()=>Response.json({error:'private provider response',code:'__proto__'},{status:503}),/Check trip details/],
   [()=>{throw Error('private transport token')},/Check trip details/]
  ]){
   const messages=[], output={textContent:''};let calls=0;
   const client=createSecureDriverBookingClient({fetcher:async()=>{calls++;return response()}});
   const context={secureManualBusy:false,secureManualState:null,secureDriverClient:async()=>client,[makeDraft]:()=>input,[present]:()=>assert.fail('no quote'),$:()=>output,toast:s=>messages.push(s),showToast:s=>messages.push(s)};
   await runInNewContext(source+'\n'+fn+'()',context);
   const msg=field?output.textContent:messages.at(-1);
   assert.match(msg,want,path);assert.doesNotMatch(msg,/private|__proto__/,path);assert.equal(calls,1);assert.equal(context.secureManualBusy,false);assert.deepEqual(input,draft);
  }
  const quote={status:'quote',estimateCents:5500}, output={textContent:''};let presented=0;
  const client=createSecureDriverBookingClient({fetcher:async()=>Response.json(quote)});
  const context={secureManualBusy:false,secureManualState:null,secureDriverClient:async()=>client,[makeDraft]:()=>input,[present]:(key,result)=>{assert.equal(key,JSON.stringify(draft));assert.deepEqual(result,quote);presented++},$:()=>output,toast:()=>assert.fail(),showToast:()=>assert.fail()};
  await runInNewContext(source+'\n'+fn+'()',context);assert.equal(presented,1);assert.equal(context.secureManualBusy,false);
 }
});

test('manual quote client keeps fare-review and success contracts unchanged',async()=>{
 for(const [status,body] of [[200,{status:'quote',estimateCents:5500}],[200,{status:'requested',revision:1}],[409,{status:'quote_changed',estimateCents:6000}]]){
  const c=createSecureDriverBookingClient({fetcher:async()=>Response.json(body,{status})});
  assert.deepEqual(await c.manual({action:'quote',draft:{}}),body);
 }
});
