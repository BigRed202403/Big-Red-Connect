import test from 'node:test';
import assert from 'node:assert/strict';
import {riderPreview,riderRequestPayload} from './rider-request.mjs';
const draft={pickupMs:3600000,durationMinutes:120,passengers:4,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}};
test('rider sees total, pickup fee, reservation credit and remaining estimate',()=>{
 const v=riderPreview(draft,{nowMs:0,highDemand:true,pickupFeeCents:1000});
 assert.equal(v.minimumMinutes,120);assert.equal(v.estimatedTotalCents,13000);assert.equal(v.estimatedAfterReservationCents,7000);assert.equal(v.publicEnabled,false);
});
test('preview rejects past pickup, excess capacity and insufficient duration',()=>{
 for(const d of [{...draft,pickupMs:0},{...draft,passengers:5},{...draft,durationMinutes:60}])assert.throws(()=>riderPreview(d,{nowMs:0,highDemand:true,pickupFeeCents:0}));
});
test('payload requires acknowledgement and drops forged pricing and payment claims',()=>{
 assert.throws(()=>riderRequestPayload(draft,false));
 const payload=riderRequestPayload({...draft,pickupFeeCents:0,verified:true,highDemand:false,itinerary:{...draft.itinerary,secret:'x'}},true);
 assert.equal(payload.verified,undefined);assert.equal(payload.highDemand,undefined);assert.equal(payload.pickupFeeCents,undefined);assert.equal(payload.itinerary.secret,undefined);assert.equal(payload.acknowledged,true);
});
