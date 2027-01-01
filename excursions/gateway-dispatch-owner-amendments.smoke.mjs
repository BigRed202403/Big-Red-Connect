import test from 'node:test';
import assert from 'node:assert/strict';
import {writeConflictInput,operationRequest} from './dispatch-automation.local.mjs';
const ride={id:'ride-a',revision:2,status:'COMPLETED',type:'RESERVATION',scheduledFor:'2030-01-01T12:00:00.000Z',pickup:{address:'A'},dropoff:{address:'B'},stops:[],metadata:{planBy:'pickup'}};
const command={operation:'update',bookingId:ride.id,data:{action:'edit',commandId:'amend-a',expectedRevision:2,patch:{dropoff:'C'},estimateCents:null}};
const env=row=>({DISPATCH_BOOKINGS:{fetch:async()=>Response.json({booking:row})}});
test('closed exact-ID correction skips irrelevant slot guard but rejects stale revision and schedule changes',async()=>{assert.equal(await writeConflictInput(env(ride),command),null);assert.match((await writeConflictInput(env({...ride,revision:3}),command)).error,/revision changed/);assert.match((await writeConflictInput(env(ride),{...command,data:{...command.data,patch:{scheduledFor:null}}})).error,/Historical schedule/);assert.deepEqual(operationRequest(command).body.patch,{dropoff:'C'});});
test('ordinary confirmed destination patch retains existing pickup time under conflict guard',async()=>{const w=await writeConflictInput(env({...ride,status:'ACCEPTED'}),command);assert.equal(w.pickup,'A');assert.equal(w.dropoff,'C');assert.equal(w.scheduledFor,ride.scheduledFor);assert.equal(w.bookingId,ride.id);});
test('customer metadata patch avoids routing and forged ownership fields fail validation',async()=>{assert.equal(await writeConflictInput(env({...ride,status:'PICKED_UP'}),{...command,data:{...command.data,patch:{notes:'correction'}}}),null);assert.match((await writeConflictInput(env(ride),{...command,data:{...command.data,patch:{riderId:'forged'}}})).error,/revision-bound/);});
test('excursion exact-ID corrections preserve the private command and require scheduling review',async()=>{
 const excursion={id:'excursion-a',type:'EXCURSION',revision:3,status:'confirmed',pickupMs:Date.parse(ride.scheduledFor),itinerary:{pickup:'A',dropoff:'B'}};
 const c={operation:'update',bookingId:excursion.id,data:{action:'amendExcursion',expectedRevision:3,commandId:'amend-excursion',reviewed:true,patch:{description:'Corrected'},estimateCents:null}};
 assert.equal(await writeConflictInput(env(excursion),c),null);assert.deepEqual(operationRequest(c).body,c.data);
 assert.match((await writeConflictInput(env(ride),{...c,data:{...c.data,expectedRevision:2}})).error,/excursion booking/);
 assert.equal((await writeConflictInput(env(excursion),{...c,data:{...c.data,patch:{pickupMs:excursion.pickupMs+60000}}})).bookingId,excursion.id);
 assert.match((await writeConflictInput(env({...excursion,status:'active'}),{...c,data:{...c.data,patch:{durationMinutes:120}}})).error,/Command Center/);
});
