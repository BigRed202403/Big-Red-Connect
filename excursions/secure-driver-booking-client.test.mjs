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
