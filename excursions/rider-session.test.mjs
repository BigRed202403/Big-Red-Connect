import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiderSessions,SESSION_COOKIE} from './rider-session.mjs';
const origin='https://test.example';
function fixture(){
 let t=10000,used=false;const records=new Map();
 const store={async create(k,v){if(records.has(k))throw Error('collision');records.set(k,v)},async get(k){return records.get(k)},async delete(k){records.delete(k)}};
 const sessions=createRiderSessions({store,origin,now:()=>t,ttlMs:2000,consumeVerifiedProof:async p=>{if(p!=='verified-once'||used)return null;used=true;return {riderId:'canonical-rider'}}});
 return {sessions,records,advance:()=>t+=2000,store};
}
const req=(cookie,method='GET',headers={})=>new Request(origin+'/secure-rider/payment',{method,headers:{...(cookie?{Cookie:cookie}:{}),...headers}});
async function issue(s){return (await s.issue('verified-once')).setCookie.split(';')[0]}
test('verified proof creates opaque secure cookie; storage contains only digest',async()=>{const {sessions,records}=fixture();const {setCookie}=await sessions.issue('verified-once');assert.match(setCookie,/; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=2$/);const c=setCookie.split(';')[0];assert.deepEqual(await sessions.authenticate(req(c)),{id:'canonical-rider',role:'rider'});assert.equal(records.size,1);assert.notEqual([...records.keys()][0],c.split('=')[1]);assert.equal(JSON.stringify([...records]).includes(c.split('=')[1]),false)});
test('unverified proof and proof replay cannot issue sessions',async()=>{const {sessions}=fixture();await assert.rejects(sessions.issue('phone-number'));await issue(sessions);await assert.rejects(sessions.issue('verified-once'))});
test('forged headers, unknown tokens, and duplicate cookies fail closed',async()=>{const {sessions}=fixture();const c=await issue(sessions);assert.equal(await sessions.authenticate(req(null,'GET',{'X-Rider-Id':'canonical-rider','X-Role':'rider'})),null);assert.equal(await sessions.authenticate(req(SESSION_COOKIE+'='+'a'.repeat(64))),null);assert.equal(await sessions.authenticate(req(c+'; '+c)),null)});
test('expiry is enforced by server time at boundary',async()=>{const {sessions,advance}=fixture();const c=await issue(sessions);advance();assert.equal(await sessions.authenticate(req(c)),null)});
test('mutating requests require exact origin and revocation immediately invalidates token',async()=>{const {sessions}=fixture();const c=await issue(sessions);assert.equal(await sessions.authenticate(req(c,'POST')),null);assert.equal(await sessions.authenticate(req(c,'POST',{Origin:origin+'.evil'})),null);assert.deepEqual(await sessions.authenticate(req(c,'POST',{Origin:origin})),{id:'canonical-rider',role:'rider'});await assert.rejects(sessions.revoke(req(c,'POST')));assert.match((await sessions.revoke(req(c,'POST',{Origin:origin}))).setCookie,/Max-Age=0$/);assert.equal(await sessions.authenticate(req(c)),null)});
test('unavailable private storage fails closed',async()=>{const {sessions,store}=fixture();const c=await issue(sessions);store.get=async()=>{throw Error('offline')};assert.equal(await sessions.authenticate(req(c)),null)});
test('missing trusted dependencies and insecure origins are rejected',()=>{assert.throws(()=>createRiderSessions());const store={create(){},get(){},delete(){}};assert.throws(()=>createRiderSessions({store,consumeVerifiedProof(){},origin:'http://test.example'}))});
