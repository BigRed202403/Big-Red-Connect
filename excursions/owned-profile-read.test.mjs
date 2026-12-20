import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnedProfileReadHost} from './owned-profile-read.mjs';
const origin='https://example.com';
const profile={riderId:'rider-a',phone:'4055550123',name:'Test',gateCode:'synthetic',notifyPref:'all',internal:'not exposed'};
function host({actor={role:'rider',id:'rider-a'},ready=true,record=profile}={}){
 return createOwnedProfileReadHost({origin,isReady:()=>ready,sessions:{authenticate:async()=>actor},profileStore:{get:async key=>{assert.equal(key,'profile:rider-a');return JSON.stringify(record)}}});
}
const req=(suffix='',opts={})=>new Request(origin+'/secure-rider/profile'+suffix,opts);
test('owned profile returns allowed fields without internal metadata',async()=>{
 const r=await host()(req());assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store, private');const p=await r.json();assert.equal(p.riderId,'rider-a');assert.equal(p.gateCode,'synthetic');assert.equal(p.internal,undefined);
});
test('unauthenticated and non-rider actors denied',async()=>{
 for(const actor of [null,{role:'owner',id:'rider-a'},{role:'rider',id:'invalid'}])assert.equal((await host({actor})(req())).status,401);
});
test('caller-selected identity and cross-site requests denied',async()=>{
 assert.equal((await host()(req('?riderId=rider-b'))).status,404);
 assert.equal((await host()(req('',{headers:{'Sec-Fetch-Site':'cross-site'}}))).status,404);
 assert.equal((await host()(req('',{headers:{Origin:'https://other.example'}}))).status,404);
});
test('disabled boundary and writes denied',async()=>{
 assert.equal((await host({ready:false})(req())).status,404);
 assert.equal((await host()(req('',{method:'PUT'}))).status,405);
});
test('mismatched stored identity and invalid phone denied',async()=>{
 for(const record of [{...profile,riderId:'rider-b'},{...profile,phone:'bad'}])assert.equal((await host({record})(req())).status,404);
});
