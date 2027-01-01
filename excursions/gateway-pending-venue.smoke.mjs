import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {test} from 'node:test';
const code=await readFile(process.argv[2] || 'dispatch-automation.pending.mjs','utf8');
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
test('pending sponsor is workflow only and has no reservation conflict guard or tender',async()=>{
 const data={...body,status:'REQUESTED',commandId:'assign-1'};
 assert.equal(validBookingBody(data,'PUT',true),true);
 assert.equal(validBookingBody(data,'PUT',false),false);
 assert.equal(validBookingBody({...data,paymentMethod:'cash'},'PUT',true),false);
 assert.equal(validBookingBody({...data,bufferOverride:true},'PUT',true),false);
 const {sponsor,...bare}=data;assert.equal(validBookingBody(bare,'PUT',true),false);
 assert.equal(await writeConflictInput({}, {...op,data}),null);
 let written;
 const env={LEGACY_GATEWAY_SECRET:'test-secret',BRC_PRIVATE_DISPATCH_WRITE_ENABLED:'true',DISPATCH_WRITES:{fetch:async (url,opts)=>{written=JSON.parse(opts.body);return Response.json({ok:true});}}};
 await dispatchWorkflowCommand(operationRequest({...op,data}),env,()=>{throw Error('public fallback')});
 assert.deepEqual(written,data);
});
test('historical completion is trusted workflow only and never books a new window',async()=>{
 const data={...body,status:'COMPLETED',reconcileServiceDate:'2027-01-01'};
 assert.equal(validBookingBody(data,'PUT',true),true);
 assert.equal(validBookingBody(data,'PUT',false),false);
 for(const bad of [{...data,bufferOverride:true},{...data,paymentMethod:'cash'},{...data,reconcileServiceDate:'bad'},{...data,status:'ACCEPTED'}])assert.equal(validBookingBody(bad,'PUT',true),false);
 assert.equal(await writeConflictInput({}, {...op,data}),null);
});
