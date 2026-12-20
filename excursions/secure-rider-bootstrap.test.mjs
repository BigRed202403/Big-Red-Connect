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
