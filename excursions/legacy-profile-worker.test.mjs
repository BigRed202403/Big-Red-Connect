import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './legacy-profile-worker.mjs';
test('integrated Worker preserves health and denies direct legacy access when fenced',async()=>{
 const env={LEGACY_PROFILE_MODE:'legacy',RIDER_PROFILE:{get:async()=>assert.fail('unexpected data read'),put:async()=>assert.fail('unexpected write')}};
 const request=(path,method='GET')=>new Request('https://example.test'+path,{method});
 const health=await worker.fetch(request('/'),env);
 assert.equal(health.status,200);assert.equal((await health.json()).service,'bigred-profile');
 assert.equal((await worker.fetch(request('/api/rider/profile','OPTIONS'),env)).status,204);
 env.LEGACY_PROFILE_MODE='fenced';
 for(const [path,method] of [['/api/rider/login','POST'],['/api/rider/profile','GET'],['/api/rider/profile','PUT'],['/','GET']]){
  assert.equal((await worker.fetch(request(path,method),env)).status,503);
 }
});
