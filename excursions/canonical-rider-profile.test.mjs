import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanonicalProfileReader} from './canonical-rider-profile.mjs';
test('canonical ID lookup uses private profile key, exact embedded ID and normalized phone only',async()=>{
 let keys=[],p={riderId:'rider-a',phone:'2025550101',homeAddress:'private',gateCode:'private'};
 const read=createCanonicalProfileReader({profileStore:{get:async k=>{keys.push(k);return JSON.stringify(p)}}});
 assert.deepEqual(await read('rider-a'),{riderId:'rider-a',phone:'+12025550101'});
 assert.deepEqual(keys,['profile:rider-a']);
 assert.equal(await read('profile_phone:2025550101'),null);
 p.riderId='rider-b';assert.equal(await read('rider-a'),null);
 p.riderId='rider-a';p.phone='invalid';assert.equal(await read('rider-a'),null);
 assert.equal(keys.some(k=>k.startsWith('profile_phone:')),false);
});
