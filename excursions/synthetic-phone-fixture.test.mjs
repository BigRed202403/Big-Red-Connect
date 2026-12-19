import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createSyntheticPhoneFixture,routeSyntheticPhoneFixture,FIXTURE_PHONE,FIXTURE_RIDER,FIXTURE_CODE} from './synthetic-phone-fixture.mjs';
const origin='https://phone-fixture.example',env={EXCURSION_ENVIRONMENT:'staging',PHONE_FIXTURE_ENABLED:'true',PHONE_FIXTURE_ORIGIN:origin,EXCURSION_STAGING_ORIGIN:'https://existing.example',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_ACCESS_AUD:'fixture-aud',EXCURSION_OWNER_EMAIL:'owner@example.test'};
const access={access:{aud:'fixture-aud',getIdentity:async()=>({email:'owner@example.test'})}};
function request(path,{body,cookie,from=origin,site=origin,headers={}}={}){
 return new Request(site+path,{method:body===undefined?'GET':'POST',headers:{Origin:from,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})});
}
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 let time=100000,called=0;
 const host=await createSyntheticPhoneFixture({ctx:{storage},env,now:()=>time});
 const config={...env,PHONE_FIXTURE_PRIVATE:{getByName(name){assert.equal(name,'synthetic-phone-v1');return {fetch(req){called++;return host(req)}}}}};
 return {db,config,called:()=>called,advance:ms=>time+=ms,send:(path,opts,ctx=access,override={})=>routeSyntheticPhoneFixture(request(path,opts),{...config,...override},ctx)};
}
test('owner-only fixture denies every route, including assets, without authentic runtime Access identity',async t=>{
 const f=await fixture(t);
 for(const path of ['/','/login.js','/login.css','/begin','/verify','/secure-rider/notification-identity','/logout']){
  assert.equal((await f.send(path,{headers:{'Cf-Access-Authenticated-User-Email':'owner@example.test','X-Role':'owner'}},{})).status,404);
 }
 for(const ctx of [{access:{...access.access,aud:'wrong'}},{access:{...access.access,getIdentity:async()=>({email:'other@example.test'})}},{access:{...access.access,getIdentity:async()=>({email:'owner@example.test',service_token_id:'test'})}}])assert.equal((await f.send('/',{},ctx)).status,404);
 assert.equal(f.called(),0);
});
test('disabled, production, shared origin, cross-site, wrong host and unknown routes deny before storage',async t=>{
 const f=await fixture(t);
 for(const override of [{PHONE_FIXTURE_ENABLED:'false'},{EXCURSION_ENVIRONMENT:'production'},{EXCURSION_STAGING_ORIGIN:origin},{EXCURSION_ADMIN_ENABLED:'false'},{PHONE_FIXTURE_ORIGIN:''}])assert.equal((await f.send('/',{},access,override)).status,404);
 for(const [p,o] of [['/',{from:'https://other.example'}],['/',{site:'https://other.example'}],['/',{headers:{'Sec-Fetch-Site':'cross-site'}}],['/login.js?x=y',{}],['/secure-admin/rider-identity-review',{}]])assert.equal((await f.send(p,o)).status,404);
 assert.equal(f.called(),0);
});
test('mobile page and assets are no-store, same-origin and have no external provider scripts',async t=>{
 const f=await fixture(t);
 const page=await f.send('/');assert.equal(page.status,200);assert.match(page.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);assert.match(page.headers.get('Cache-Control'),/no-store/);
 const html=await page.text();assert.match(html,/viewport/);assert.match(html,/synthetic rider only/);assert.match(html,/4065550123/);assert.doesNotMatch(html,/https?:\/\//);
 assert.match(await (await f.send('/login.js')).text(),/secure-rider\/notification-identity/);
});
test('HTTP begin, reject wrong code, verify, read alias, reject replay, and revoke session',async t=>{
 const f=await fixture(t);
 assert.equal((await f.send('/secure-rider/notification-identity')).status,401);
 const start=await f.send('/begin',{body:{phone:FIXTURE_PHONE}});assert.equal(start.status,200);
 const {challenge}=await start.json();assert.match(challenge,/^[a-f0-9]{64}$/);
 const body={phone:FIXTURE_PHONE,challenge,code:FIXTURE_CODE};
 assert.equal((await f.send('/verify',{body:{...body,code:'000000'}})).status,401);
 const results=await Promise.all([f.send('/verify',{body}),f.send('/verify',{body})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);
 const cookie=results.find(r=>r.ok).headers.get('Set-Cookie');assert.match(cookie,/__Host-brc-rider=.*; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=900/);
 const pair=cookie.split(';')[0];
 assert.deepEqual(await (await f.send('/secure-rider/notification-identity',{cookie:pair})).json(),{externalId:FIXTURE_RIDER});
 assert.equal((await f.send('/verify',{body})).status,401);
 assert.equal((await f.send('/secure-rider/notification-identity',{cookie:pair},{})).status,404);
 const logout=await f.send('/logout',{body:{},cookie:pair});assert.equal(logout.status,200);assert.match(logout.headers.get('Set-Cookie'),/Max-Age=0/);
 assert.equal((await f.send('/secure-rider/notification-identity',{cookie:pair})).status,401);
});
test('only reserved phone, bounded strict request schemas, same-origin POST and rate limit',async t=>{
 const f=await fixture(t);
 for(const body of [{phone:'+14065550124'},{phone:FIXTURE_PHONE,riderId:'rider-other'},{phone:'x'.repeat(600)},'{"phone":null}','[]','{'])assert.equal((await f.send('/begin',{body})).status,401);
 assert.equal((await f.send('/begin',{body:{phone:FIXTURE_PHONE},headers:{'Content-Type':'text/plain'}})).status,401);
 assert.equal((await f.send('/begin',{body:{phone:FIXTURE_PHONE},from:'https://other.example'})).status,404);
 assert.equal((await f.send('/begin',{body:{phone:FIXTURE_PHONE}})).status,200);
 assert.equal((await f.send('/begin',{body:{phone:FIXTURE_PHONE}})).status,401);
 const rows=f.db.prepare('SELECT * FROM phone_verification_challenges').all();assert.equal(rows.length,1);assert.doesNotMatch(JSON.stringify(rows),/4065550123|123456/);
});
test('expired challenge and cookie do not authenticate; fresh fixture session remains bounded',async t=>{
 const f=await fixture(t);let start=await f.send('/begin',{body:{phone:FIXTURE_PHONE}});let {challenge}=await start.json();
 f.advance(300001);assert.equal((await f.send('/verify',{body:{phone:FIXTURE_PHONE,challenge,code:FIXTURE_CODE}})).status,401);
 start=await f.send('/begin',{body:{phone:FIXTURE_PHONE}});({challenge}=await start.json());
 const r=await f.send('/verify',{body:{phone:FIXTURE_PHONE,challenge,code:FIXTURE_CODE}});assert.equal(r.status,200);
 const cookie=r.headers.get('Set-Cookie').split(';')[0];f.advance(900001);
 assert.equal((await f.send('/secure-rider/notification-identity',{cookie})).status,401);
});

test('owner-authenticated root query is discarded with a fixed redirect, never forwarded to private storage',async t=>{
 const f=await fixture(t),query='/?test=ignored&next=https%3A%2F%2Fother.example';
 const r=await f.send(query,{headers:{'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate'}});
 assert.equal(r.status,303);assert.equal(r.headers.get('Location'),'/');assert.match(r.headers.get('Cache-Control'),/no-store/);assert.equal(await r.text(),'');
 assert.equal((await f.send(query,{},{})).status,404);
 assert.equal((await f.send(query,{from:'https://other.example'})).status,404);
 assert.equal((await f.send(query,{body:{}})).status,404);
 for(const p of ['/login.js','/login.css','/begin','/verify','/logout','/secure-rider/notification-identity'])assert.equal((await f.send(p+'?test=ignored')).status,404);
 assert.equal(f.called(),0);assert.equal((await f.send('/')).status,200);
});
