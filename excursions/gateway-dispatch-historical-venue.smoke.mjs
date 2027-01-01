import test from 'node:test';
import assert from 'node:assert/strict';
import {writeConflictInput,operationRequest,validBookingBody,dispatchWorkflowCommand} from './dispatch-automation.local.mjs';
const draft={pickup:'A',dropoff:'B',scheduledFor:null,tracking:false,venueSponsorshipRequired:true};
const cmd={operation:'create',data:{action:'historicalVenueImport',draft,sourceReference:'ACfixture-history',serviceDate:'2027-01-01',confirmedCompleted:true,sponsor:{accountId:'fixture-venue',manualRequesterPhone:'+14055550123',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:2250}}};
test('historical import is restricted to trusted workflow, explicitly completed, exact schema, skips only prospective conflict guard',async()=>{
 assert.equal(validBookingBody(cmd.data,'POST'),false);
 assert.equal(validBookingBody(cmd.data,'POST',true),true);
 assert.equal(await writeConflictInput({},cmd),null);
 for(const data of [{...cmd.data,confirmedCompleted:false},{...cmd.data,draft:{...draft,scheduledFor:'2027-01-02'}},{...cmd.data,draft:{...draft,venueSponsorshipRequired:false}},{...cmd.data,sponsor:{...cmd.data.sponsor,requesterVerified:false}},{...cmd.data,paymentMethod:'cash'}]){
   assert.equal(validBookingBody(data,'POST',true),false);
   assert.ok((await writeConflictInput({}, {...cmd,data})).error);
 }
 let calls=0;
 const command=operationRequest(cmd);
 const res=await dispatchWorkflowCommand(command,{LEGACY_GATEWAY_SECRET:'fixture-only',BRC_PRIVATE_DISPATCH_WRITE_ENABLED:'true',DISPATCH_WRITES:{fetch:async(url,o)=>{calls++;assert.match(url,/api\/admin\/bookings\/manual$/);assert.equal(o.method,'POST');assert.deepEqual(JSON.parse(o.body),cmd.data);return Response.json({status:'completed',id:'real-fixture',revision:3})}}},()=>assert.fail('public fallback'));
 assert.equal(calls,1);assert.equal((await res.json()).status,'completed');
});
