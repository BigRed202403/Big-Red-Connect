import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchFetch,operationRequest,writeConflictInput,dispatchWorkflowCommand} from './dispatch-automation.local.mjs';
import {createPrivateDispatchWriteHost} from './private-dispatch-write.mjs';
const url='https://bigredconnectokc.com/automation/dispatch';
const draft={phone:'5550100000',name:'Example',pickup:'Example A',dropoff:'Example B',stops:[],scheduledFor:'2030-01-01T12:00:00.000Z',passengers:2,notes:'',airport:'auto',tracking:false,gate:'',luggageCount:0};
const create={action:'create',draft,requestId:'stable-test',estimateCents:2500};
const transition={action:'transition',expectedRevision:3,commandId:'stable-update',status:'ENROUTE'};
function setup(enabled=true){
 const calls=[],routed=[];
 const downstream=kind=>async req=>{routed.push({kind,body:await req.json()});return Response.json({status:'ok'})};
 const privateHost=createPrivateDispatchWriteHost({origin:'https://bigredconnectokc.com',isReady:()=>true,manual:downstream('manual'),transition:downstream('transition'),edit:downstream('edit')});
 const env={LEGACY_GATEWAY_SECRET:'synthetic-legacy',DISPATCH_CLIENT_ID:'synthetic-id',DISPATCH_CLIENT_SECRET:'synthetic-secret',BRC_PRIVATE_DISPATCH_WRITE_ENABLED:enabled?'true':'false',DISPATCH_BOOKINGS:{fetch:async(u,opts)=>{calls.push({binding:'read',u,opts});return Response.json([])}},DISPATCH_WRITES:{fetch:async(u,opts)=>{calls.push({binding:'write',u,opts});return privateHost(new Request(u,opts),{})}}};
 const send=(path,method,body,auth='valid')=>dispatchFetch(new Request(url+path,{method,headers:{'Content-Type':'application/json',...(auth==='none'?{}:{'CF-Access-Client-Id':'synthetic-id','CF-Access-Client-Secret':auth==='valid'?'synthetic-secret':'wrong'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 return {calls,routed,send,env}
}
test('existing reads unchanged; no legacy payload or invalid credential may call writes',async()=>{const x=setup();assert.equal((await x.send('/bookings?scope=active','GET')).status,200);assert.equal(x.calls[0].binding,'read');for(const auth of ['none','bad'])assert.equal((await x.send('/bookings/manual','POST',create,auth)).status,403);assert.equal((await x.send('/bookings/manual','POST',{rider_phone:'5550100000'})).status,400);assert.equal((await x.send('/bookings/ride-1','PUT',{status:'ENROUTE'})).status,400);assert.equal(x.calls.length,1)});
test('enabled gateway dispatches quote, creation, transition and edit only to new named binding',async()=>{const x=setup();for(const [path,method,body] of [['/bookings/manual','POST',{action:'quote',draft}],['/bookings/manual','POST',create],['/bookings/ride-1','PUT',transition],['/bookings/ride-1','PUT',{action:'edit',expectedRevision:4,commandId:'edit',draft,estimateCents:null}]])assert.equal((await x.send(path,method,body)).status,200);assert.ok(x.calls.every(c=>c.binding==='write'));assert.deepEqual(x.routed.map(c=>c.kind),['manual','manual','transition','edit']);assert.deepEqual(x.routed[1].body,create);assert.equal(x.routed[2].body.expectedRevision,3);assert.equal(x.calls[0].opts.headers['X-Admin-Secret'],undefined)});
test('gate off or missing binding fails closed without routing to legacy',async()=>{const x=setup(false);assert.equal((await x.send('/bookings/manual','POST',create)).status,503);assert.equal(x.calls.length,0);const y=setup();delete y.env.DISPATCH_WRITES;assert.equal((await y.send('/bookings/manual','POST',create)).status,503);assert.equal(y.calls.length,0)});
test('workflow names retained and unsafe legacy writes refused',()=>{assert.equal(operationRequest({operation:'create',data:create}).path,'/bookings/manual');assert.equal(operationRequest({operation:'update',bookingId:'ride-1',data:transition}).path,'/bookings/ride-1');assert.throws(()=>operationRequest({operation:'create',data:{rider_phone:'5550100000'}}));assert.throws(()=>operationRequest({operation:'update',bookingId:'ride-1',data:{status:'ACCEPTED'}}));assert.equal(operationRequest({operation:'list'}).method,'GET')});
test('advisory conflict guard skips quotes, rejects stale writes and converts dropoff-time acceptance to pickup time',async()=>{
 const row={id:'ride-1',revision:3,scheduledFor:'2030-01-01T12:00:00.000Z',pickup:{address:'Example A'},dropoff:{address:'Example B'},stops:[],metadata:{planBy:'dropoff'},metrics:{minutes:20}};
 const env={DISPATCH_BOOKINGS:{fetch:async()=>Response.json({booking:row,revision:3})}};
 assert.equal(await writeConflictInput(env,{operation:'create',data:{action:'quote',draft}}),null);
 const input=await writeConflictInput(env,{operation:'update',bookingId:'ride-1',data:{...transition,status:'ACCEPTED'}});assert.equal(input.scheduledFor,'2030-01-01T11:40:00.000Z');
 assert.match((await writeConflictInput(env,{operation:'update',bookingId:'ride-1',data:{...transition,status:'ACCEPTED',expectedRevision:2}})).error,/revision changed/);
 assert.match((await writeConflictInput(env,{operation:'update',bookingId:'ride-1',data:{action:'edit',expectedRevision:3,commandId:'edit',draft:{...draft,pickup:'Different'},estimateCents:2500}})).error,/Drop-off timed/);
});
test('account workflow calls only private binding for canonical writes; gate remains enforced',async()=>{
 const x=setup();let external=0;const call=async()=>{external++;return Response.json([])};
 const command=operationRequest({operation:'create',data:{action:'quote',draft}});
 assert.equal((await dispatchWorkflowCommand(command,x.env,call)).status,200);
 assert.equal(x.calls[0].binding,'write');assert.equal(external,0);
 assert.equal((await dispatchWorkflowCommand({...command,body:{rider_phone:'5550100000'}},x.env,call)).status,400);
 x.env.BRC_PRIVATE_DISPATCH_WRITE_ENABLED='false';
 assert.equal((await dispatchWorkflowCommand(command,x.env,call)).status,503);
 assert.equal(x.calls.length,1);assert.equal(external,0);
 assert.equal((await dispatchWorkflowCommand(operationRequest({operation:'list'}),x.env,call)).status,200);
 assert.equal(external,1);
});
