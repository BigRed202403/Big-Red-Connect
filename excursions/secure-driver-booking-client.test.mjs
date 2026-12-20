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
