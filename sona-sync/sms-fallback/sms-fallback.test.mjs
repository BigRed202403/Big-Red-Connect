import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibleRideText,handleOffDutySms,FALLBACK_TEXT} from './sms-fallback.mjs';
const time=1700000000000;
const event={id:'ACtest123',phone:'+14055550101',eventAt:time,text:'Can I get a ride tonight?'};
function fixture(overrides={}){
 const sent=[],claims=new Set();
 const opts={event,enabled:true,soleResponderVerified:true,now:()=>time,
 getDuty:async()=>({routing:'off-duty',effectiveStatus:'offline',offDutyEpoch:'period-1'}),
 hasProtectedReservation:async()=>false,getRecentOutbound:async()=>false,recipientKey:async()=> 'a'.repeat(64),
 claimOnce:async({key,epoch})=>{const id=key+epoch;if(claims.has(id))return false;claims.add(id);return true},
 send:async msg=>sent.push(msg),...overrides};
 return {opts,sent};
}
for(const t of ['BRC VERIFY aabbccdd12345678aabbccdd12345678','STOP','HELP','Where are you?','I am outside','Can I cancel my ride?','I paid for the ride','Can I get a ride for my confirmed reservation?','Thanks','123456'])test('excluded: '+t,()=>assert.equal(eligibleRideText(t),false));
for(const t of ['RED','Can I get a ride tonight?','I need a pickup','Looking for transportation','Ride ASAP'])test('request: '+t,()=>assert.equal(eligibleRideText(t),true));
test('offline eligible',async()=>{const f=fixture();assert.equal(await handleOffDutySms(f.opts),'sent');assert.deepEqual(f.sent,[{to:event.phone,text:FALLBACK_TEXT}])});
test('away eligible',async()=>{const f=fixture({getDuty:async()=>({routing:'off-duty',effectiveStatus:'away',offDutyEpoch:'period-1'})});assert.equal(await handleOffDutySms(f.opts),'sent')});
for(const [label,override,result] of [
 ['disabled',{enabled:false},'disabled'],['native Sona active/unknown',{soleResponderVerified:false},'disabled'],
 ['online',{getDuty:async()=>({routing:'on-duty',effectiveStatus:'online'})},'not-off-duty'],
 ['unknown state',{getDuty:async()=>null},'not-off-duty'],
 ['confirmed ride',{hasProtectedReservation:async()=>true},'protected'],
 ['unknown ride',{hasProtectedReservation:async()=>null},'protected'],
 ['recent conversation',{getRecentOutbound:async()=>true},'recent-or-unknown'],
 ['history unavailable',{getRecentOutbound:async()=>null},'recent-or-unknown'],
 ['stale event',{event:{...event,eventAt:time-301000}},'excluded'],
 ['invalid sender',{event:{...event,phone:'123'}},'excluded'],
 ['verification',{event:{...event,text:'BRC VERIFY abcdefabcdefabcdefabcdefabcdefab'}},'excluded'],
 ['unknown epoch',{getDuty:async()=>({routing:'off-duty',effectiveStatus:'offline'})},'not-off-duty']
])test(label,async()=>{const f=fixture(override);assert.equal(await handleOffDutySms(f.opts),result);assert.equal(f.sent.length,0)});
test('parallel messages only one reply',async()=>{const f=fixture();const results=await Promise.all([handleOffDutySms(f.opts),handleOffDutySms({...f.opts,event:{...event,id:'ACtest456'}})]);assert.deepEqual(results.sort(),['duplicate','sent']);assert.equal(f.sent.length,1)});
test('new off-duty epoch permits new reply',async()=>{const f=fixture();await handleOffDutySms(f.opts);assert.equal(await handleOffDutySms({...f.opts,getDuty:async()=>({routing:'off-duty',effectiveStatus:'away',offDutyEpoch:'period-2'})}),'sent');assert.equal(f.sent.length,2)});
test('status changes before claim',async()=>{let calls=0;const f=fixture({getDuty:async()=>++calls===1?{routing:'off-duty',effectiveStatus:'offline',offDutyEpoch:'period-1'}:{routing:'on-duty',effectiveStatus:'online'}});assert.equal(await handleOffDutySms(f.opts),'duty-changed');assert.equal(f.sent.length,0)});
test('uncertain delivery not retried',async()=>{let count=0;const f=fixture({send:async()=>{count++;throw Error('timeout')}});assert.equal(await handleOffDutySms(f.opts),'unavailable');assert.equal(await handleOffDutySms(f.opts),'duplicate');assert.equal(count,1)});
test('reservation lookup failure fails closed',async()=>{const f=fixture({hasProtectedReservation:async()=>{throw Error('unavailable')}});assert.equal(await handleOffDutySms(f.opts),'unavailable');assert.equal(f.sent.length,0)});
