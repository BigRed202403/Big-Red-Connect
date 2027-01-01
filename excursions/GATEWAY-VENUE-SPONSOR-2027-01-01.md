# Manual venue-sponsored dispatch gateway release — 2027-01-01

Live gateway v96 0b163056-0ef2-4dc5-8467-377764d5c6d6, deployment dba077a0-c065-4ab8-bc94-c4511f27a434, 100%; rollback v95 d966144d-26b5-4e08-bbb9-1e378a42a901. Baseline and patched module SHA-256: 0e1326715dfd19135f570f4348a24bde28c4ff8360a64fa1ec2bb6fe0538ec1d / 1909b6302d803ce48f4e16c3db4e1a7ecbe168a4d16866e55cc93c6da3590d82. Exact nine live modules, all 15 bindings, runtime/handlers unchanged. Four isolated focused tests passed. No real acceptance exercised; live list/status verified. Candidate and payment/availability/SMS unchanged. Full suite not run on this targeted hotfix; integrate and run it in Web project. The existing secure host validates sponsorship and actual venue authorization; this change permits the exact manual sponsor object through Workflow only, not the public HTTP service-token surface. Guide updated separately.

## Exact patch

```diff
--- a/dispatch-automation.js
+++ b/dispatch-automation.js
@@ -1205,7 +1205,12 @@
 const dispatchKeys=(v,keys)=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
 const dispatchCommandId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
 const dispatchWhole=v=>Number.isSafeInteger(v)&&v>=0;
-function validBookingBody(body,method){
+// Sponsored acceptance is available only through the account-authorized Workflow.
+function validManualSponsor(s){
+ const fields=['accountId','manualRequesterPhone','requesterVerified','sponsorshipConfirmed','reviewedFareCents',...(Object.hasOwn(s??{},'aboveThresholdApproved')?['aboveThresholdApproved']:[])];
+ return dispatchKeys(s,fields)&&typeof s.accountId==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(s.accountId)&&typeof s.manualRequesterPhone==='string'&&/^\+[1-9][0-9]{7,14}$/.test(s.manualRequesterPhone)&&s.requesterVerified===true&&s.sponsorshipConfirmed===true&&dispatchWhole(s.reviewedFareCents)&&s.reviewedFareCents>0&&(!Object.hasOwn(s,'aboveThresholdApproved')||s.aboveThresholdApproved===true);
+}
+function validBookingBody(body,method,workflow=false){
  if(!object(body))return false;
  if(method==='POST'){
   if(body.action==='quote')return dispatchKeys(body,['action','draft'])&&object(body.draft);
@@ -1214,7 +1219,9 @@
  if(method!=='PUT'||!dispatchCommandId(body.commandId)||!dispatchWhole(body.expectedRevision)||body.expectedRevision<1)return false;
  if(body.action==='edit')return dispatchKeys(body,['action','draft','commandId','expectedRevision','estimateCents'])&&object(body.draft)&&(body.estimateCents===null||dispatchWhole(body.estimateCents));
  if(body.action!=='transition'||!RIDE_STATUSES.has(body.status)||body.status==='REQUESTED')return false;
- const keys=['action','commandId','expectedRevision','status',...(Object.hasOwn(body,'paymentMethod')?['paymentMethod']:[]),...(Object.hasOwn(body,'bufferOverride')?['bufferOverride']:[])];
+ const hasSponsor=Object.hasOwn(body,'sponsor');
+ if(hasSponsor&&(!workflow||body.status!=='ACCEPTED'||Object.hasOwn(body,'paymentMethod')||!validManualSponsor(body.sponsor)))return false;
+ const keys=['action','commandId','expectedRevision','status',...(Object.hasOwn(body,'paymentMethod')?['paymentMethod']:[]),...(Object.hasOwn(body,'bufferOverride')?['bufferOverride']:[]),...(hasSponsor?['sponsor']:[])];
  return dispatchKeys(body,keys)&&(!Object.hasOwn(body,'bufferOverride')||(body.status==='ACCEPTED'&&body.bufferOverride===true))&&(!Object.hasOwn(body,'paymentMethod')||(body.status==='ACCEPTED'&&['square','cash','cash_app','venmo'].includes(body.paymentMethod)));
 }
 async function dispatchWriteAuthorized(request,env){
@@ -1669,7 +1676,7 @@
   return normalizeConflictBody({scheduledFor:d.scheduledFor,pickup:d.pickup,dropoff:d.dropoff,stops:stopAddresses(d.stops),bufferMinutes:15})||{error:'Ride details incomplete for Conflict Guard'};
  }
  if(p.operation==='update'){
-  if(!ID.test(String(p.bookingId||''))||!validBookingBody(p.data,'PUT'))return {error:'Secure revision-bound command required'};
+  if(!ID.test(String(p.bookingId||''))||!validBookingBody(p.data,'PUT',true))return {error:'Secure revision-bound command required'};
   const data=p.data;
   if(data.action==='transition'&&data.status!=='ACCEPTED')return null;
   const existing=await readBookingForWriteGuard(env,p.bookingId);
@@ -1763,7 +1770,7 @@
   if (
     p.operation === 'update' &&
     ID.test(p.bookingId || '') &&
-    validBookingBody(p.data, 'PUT')
+    validBookingBody(p.data, 'PUT', true)
   ) {
     return {
       path: '/bookings/' + p.bookingId,
@@ -2194,7 +2201,7 @@
   const url = new URL(BASE + command.path);
   const route = routeFor(url.pathname, command.method, url.searchParams);
   if (route?.service === 'bookings' && ['POST', 'PUT'].includes(command.method)) {
-    if (!validBookingBody(command.body, command.method)) return reply({error:'Invalid booking command'},400);
+    if (!validBookingBody(command.body, command.method, true)) return reply({error:'Invalid booking command'},400);
     return upstreamFetch(route, env, command.method, command.body);
   }
   return call(BASE + command.path, command.method, command.body, 'valid');
```

## Focused test

```javascript
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {test} from 'node:test';
const code=await readFile(process.env.BRC_DISPATCH_MODULE_PATH||new URL('./dispatch-automation.local.mjs',import.meta.url),'utf8');
const mock=code.replace("import { WorkflowEntrypoint } from 'cloudflare:workers';","class WorkflowEntrypoint {}").replace("import {runReturningQueueControl} from './returning-queue-control.mjs';","const runReturningQueueControl=()=>{};")+'\nexport {validBookingBody,writeConflictInput,dispatchWorkflowCommand};';
const {validBookingBody,operationRequest,writeConflictInput,dispatchWorkflowCommand}=await import('data:text/javascript;base64,'+Buffer.from(mock).toString('base64'));
const sponsor={accountId:'venue_example',manualRequesterPhone:'+14055550100',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:3250};
const body={action:'transition',commandId:'accept-1',expectedRevision:1,status:'ACCEPTED',sponsor};
const op={operation:'update',bookingId:'BR-test-1',data:body};
test('manual sponsorship permitted only in workflow; exact body forwarded',async()=>{
 assert.equal(validBookingBody(body,'PUT',true),true);
 assert.equal(validBookingBody(body,'PUT'),false);
 assert.deepEqual(operationRequest(op),{path:'/bookings/BR-test-1',method:'PUT',body});
 let written;
 const env={LEGACY_GATEWAY_SECRET:'test-secret',BRC_PRIVATE_DISPATCH_WRITE_ENABLED:'true',DISPATCH_WRITES:{fetch:async (url,opts)=>{written=JSON.parse(opts.body);return Response.json({ok:true});}}};
 const ret=await dispatchWorkflowCommand(operationRequest(op),env,()=>{throw Error('public fallback')});
 assert.equal(ret.status,200);assert.deepEqual(written,body);
});
test('sponsor fails on missing/non-true consent, extra fields, wrong amount, identity or payment',()=>{
 for(const s of [null,[],{...sponsor,authority:'owner'},{...sponsor,requesterVerified:false},{...sponsor,sponsorshipConfirmed:false},{...sponsor,reviewedFareCents:0},{...sponsor,reviewedFareCents:1.5},{...sponsor,manualRequesterPhone:'4055550100'},{...sponsor,aboveThresholdApproved:false},{...sponsor,accountId:'invalid/id'},{...sponsor,inquiryId:'test'}])assert.equal(validBookingBody({...body,sponsor:s},'PUT',true),false);
 assert.equal(validBookingBody({...body,paymentMethod:'cash'},'PUT',true),false);
 assert.equal(validBookingBody({...body,status:'COMPLETED'},'PUT',true),false);
 assert.equal(validBookingBody({...body,sponsor:{...sponsor,aboveThresholdApproved:true}},'PUT',true),true);
});
test('standard transition/quote/edit not changed',()=>{
 const {sponsor,...ordinary}=body;
 for(const workflow of [false,true]){
  assert.equal(validBookingBody({...ordinary,paymentMethod:'cash'},'PUT',workflow),true);
  assert.equal(validBookingBody({...ordinary,status:'COMPLETED'},'PUT',workflow),true);
  assert.equal(validBookingBody({action:'quote',draft:{}},'POST',workflow),true);
  assert.equal(validBookingBody({action:'edit',commandId:'edit-1',expectedRevision:1,draft:{},estimateCents:null},'PUT',workflow),true);
 }
});
test('sponsored write still checks revision and reservation window',async()=>{
 const booking={id:'BR-test-1',revision:1,status:'REQUESTED',type:'RESERVATION',scheduledFor:'2027-01-01T07:30:00.000Z',pickup:{address:'Example Pickup, OK'},dropoff:{address:'Example Dropoff, OK'},stops:[]};
 const env={DISPATCH_BOOKINGS:{fetch:async()=>Response.json({booking})}};
 const input=await writeConflictInput(env,op);
 assert.equal(input.bookingId,'BR-test-1'); assert.equal(input.bufferMinutes,15);
 assert.equal((await writeConflictInput(env,{...op,data:{...body,expectedRevision:2}})).error,'Booking revision changed; reload before retrying');
 assert.equal((await writeConflictInput(env,{...op,data:{...body,sponsor:{...sponsor,requesterVerified:false}}})).error,'Secure revision-bound command required');
});
```
