import test from 'node:test';
import assert from 'node:assert/strict';
import {createLegacyProfileFence} from './legacy-profile-fence.mjs';
test('legacy profile fence denies all requests unless explicitly in legacy mode',async()=>{
 let calls=0;
 const handler=createLegacyProfileFence(async()=>{calls++;return new Response('legacy')});
 for(const mode of [undefined,'fenced','true','LEGACY','migration']){
  for(const path of ['/','/api/rider/login','/api/rider/profile','/unknown']){
   for(const method of ['GET','POST','PUT','PATCH','DELETE','OPTIONS']){
    const response=await handler(new Request('https://example.test'+path,{method}),{LEGACY_PROFILE_MODE:mode});
    assert.equal(response.status,503);assert.equal(response.headers.get('Cache-Control'),'no-store');
   }
  }
 }
 assert.equal(calls,0);
 const response=await handler(new Request('https://example.test/api/rider/profile'),{LEGACY_PROFILE_MODE:'legacy'});
 assert.equal(await response.text(),'legacy');assert.equal(calls,1);
});
