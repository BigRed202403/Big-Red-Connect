import test from 'node:test';
import assert from 'node:assert/strict';
import {bootstrapSecureRider} from '../rider/secure-rider-bootstrap.mjs';
test('secure page bootstrap uses authenticated profile and matching session',async()=>{
 const target={addEventListener(){},removeEventListener(){}};
 const calls=[];
 const request=async(url)=>{calls.push(url);return Response.json({riderId:'rider-test',name:'Test'})};
 const result=await bootstrapSecureRider({request,target});
 assert.equal(result.profile.riderId,'rider-test');
 assert.deepEqual(calls,['/secure-rider/profile','/secure-rider/identity']);
 result.session.dispose();
});
test('secure bootstrap rejects mismatched identity and unavailable profile',async()=>{
 const target={addEventListener(){assert.fail('unexpected mount')},removeEventListener(){}};
 await assert.rejects(()=>bootstrapSecureRider({target,request:async(url)=>Response.json({riderId:url.endsWith('/profile')?'rider-test':'rider-other'})}));
 await assert.rejects(()=>bootstrapSecureRider({target,request:async()=>new Response(null,{status:401})}));
});

test('signed-out secure deep link sends rider to phone verification, not legacy login',async()=>{
 const nav=[],calls=[];
 const target={location:{replace:path=>nav.push(path)},addEventListener(){assert.fail('unexpected mount')}};
 await assert.rejects(()=>bootstrapSecureRider({target,request:async(url)=>{calls.push(url);return new Response(null,{status:401})}}));
 assert.deepEqual(calls,['/secure-rider/profile']);assert.deepEqual(nav,['/secure-rider/login']);
});
test('provider outage or invalid response does not redirect or mount session',async()=>{
 const nav=[];const target={location:{replace:path=>nav.push(path)},addEventListener(){assert.fail('unexpected mount')}};
 for(const response of [new Response(null,{status:503}),Response.json({riderId:'legacy-id'})])await assert.rejects(()=>bootstrapSecureRider({target,request:async()=>response}));
 assert.deepEqual(nav,[]);
});
