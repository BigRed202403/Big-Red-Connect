import test from 'node:test';
import assert from 'node:assert/strict';
import {createVerifiedRiderSession} from './verified-rider-browser-session.mjs';
const origin='https://example.com';
test('identity uses same-origin server session and disables caching',async()=>{
 const session=createVerifiedRiderSession({origin,request:async(url,opts)=>{
 assert.equal(url,origin+'/secure-rider/identity');
 assert.equal(opts.credentials,'same-origin');assert.equal(opts.cache,'no-store');assert.equal(opts.redirect,'error');
 return Response.json({riderId:'rider-123'});
 }});
 assert.deepEqual(await session.identity(),{riderId:'rider-123'});
});
test('unauthorized session is not authenticated',async()=>{
 const session=createVerifiedRiderSession({origin,request:async()=>new Response(null,{status:401})});
 assert.equal(await session.identity(),null);
});
test('unavailable service and malformed identity fail closed',async()=>{
 for(const response of [new Response(null,{status:404}),Response.json({riderId:'invalid'})]){
 const session=createVerifiedRiderSession({origin,request:async()=>response});
 await assert.rejects(session.identity());
 }
});
test('logout calls server and rejects failed revocation',async()=>{
 const session=createVerifiedRiderSession({origin,request:async(url,opts)=>{
 assert.equal(url,origin+'/secure-rider/login/inbound/logout');assert.equal(opts.method,'POST');assert.equal(opts.body,'{}');
 return new Response(null,{status:503});
 }});
 await assert.rejects(session.logout());
});
test('reject insecure or non-origin configuration',()=>{
 for(const value of ['http://example.com','https://example.com/path'])assert.throws(()=>createVerifiedRiderSession({origin:value,request:async()=>{}}));
});
