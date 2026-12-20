import test from 'node:test';
import assert from 'node:assert/strict';
import {legacyMigrationFence} from './legacy-migration-fence.mjs';
const make=(method,path,host='https://api.example.test')=>new Request(host+path,{method});
const cors=()=>({'Access-Control-Allow-Origin':'https://example.test'});
test('legacy maintenance fence is inert unless explicitly enabled',()=>{
 for(const env of [{},{BRC_LEGACY_MIGRATION_FENCE:'false'}])for(const method of ['GET','POST','PUT','DELETE','PATCH','OPTIONS'])assert.equal(legacyMigrationFence(make(method,'/api/bookings'),env,cors),null);
});
test('legacy fence blocks all data ingress, including GET, on every hostname',async()=>{
 const env={BRC_LEGACY_MIGRATION_FENCE:'true'};
 for(const host of ['https://api.example.test','https://legacy.example.workers.dev','https://internal.test'])for(const [method,path] of [['GET','/api/driver/bookings'],['GET','/api/rider/profile'],['POST','/api/rider/login'],['POST','/api/admin/bookings/manual'],['PUT','/api/driver/bookings/test'],['DELETE','/api/bookings/test'],['PATCH','/'],['GET','/?unexpected=1']]){
  const res=legacyMigrationFence(make(method,path,host),env,cors);assert.equal(res.status,503);assert.equal(res.headers.get('Cache-Control'),'no-store, private');assert.equal(res.headers.get('Retry-After'),'120');assert.equal(res.headers.get('Access-Control-Allow-Origin'),'https://example.test');assert.equal((await res.json()).ok,false);
 }
 assert.equal(legacyMigrationFence(make('OPTIONS','/api/bookings'),env,cors),null);
 assert.equal(legacyMigrationFence(make('GET','/'),env,cors),null);
});
