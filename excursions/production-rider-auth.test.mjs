import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {profileSnapshotDigest} from './private-profile-migration.mjs';
import {createProductionRiderAuth,productionRiderAuthReady,productionQuoPreflight,PRODUCTION_LOGIN_PATH as path,PRODUCTION_QUO_PATH as hook} from './production-rider-auth.mjs';

const origin='https://example.test',phone='+12025550101',other='+12025550102',business='+12025550100',secretBytes=new Uint8Array(32).fill(7);
const envBase={EXCURSION_ENVIRONMENT:'production',EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED:'true',EXCURSION_REVIEWED_IDENTITY_READY:'true',EXCURSION_QUO_INBOUND_ENABLED:'true',EXCURSION_LEGACY_PROFILE_FENCED:'true',EXCURSION_RIDER_ORIGIN:origin,EXCURSION_IDENTITY_ADMIN_ORIGIN:origin,QUO_BUSINESS_PHONE:business,QUO_ORG_ID:'ORexample',QUO_INBOX_ID:'PNexample',QUO_WEBHOOK_SECRET:'whsec_'+Buffer.from(secretBytes).toString('base64')};
function fixture(){
 const db=new DatabaseSync(':memory:'),sql={exec:(q,...args)=>{const rows=db.prepare(q).all(...args);return {toArray:()=>rows}}};
 const storage={sql,transactionSync:fn=>{db.exec('BEGIN');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const env={...envBase},profiles=new Map([['rider-first',{riderId:'rider-first',phone}],['rider-second',{riderId:'rider-second',phone:other}]]);
 let at=Date.parse('2026-12-19T23:00:00Z'),owner=false;
 const post=(route,data,source=origin,cookie='')=>new Request(origin+route,{method:'POST',headers:{Origin:source,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(data)});
 const config={ctx:{storage},env,phoneKeySecret:new Uint8Array(32).fill(9),loadExistingProfile:async id=>profiles.get(id),authenticateOwner:async()=>owner?{id:'owner',role:'owner'}:null,resolveClientKey:async()=> 'a'.repeat(64),now:()=>at};
 const signed=async(message,sender=phone,tamper=false)=>{
  const stamp=String(Math.floor(at/1000)),id='delivery-test';
  const body=JSON.stringify({apiVersion:'2026-03-30',type:'message.received',data:{context:{orgId:'ORexample',phoneNumberId:'PNexample',senderIdentifier:sender,recipientIdentifiers:[business]},resource:{id:'ACtest',direction:'incoming',status:'received',media:[],text:message,createdAt:new Date(at).toISOString()}}});
  const key=await crypto.subtle.importKey('raw',secretBytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(id+'.'+stamp+'.'+body))).toString('base64');
  return new Request(origin+hook,{method:'POST',headers:{'Content-Type':'application/json','webhook-id':id,'webhook-timestamp':stamp,'webhook-signature':'v1,'+sig},body:tamper?body+' ':body});
 };
 return {db,env,profiles,config,post,signed,advance:ms=>at+=ms,owner:()=>owner=true};
}
test('production authority fails closed unless distinct gates and trusted dependencies are present',async()=>{
 const f=fixture();
 for(const k of ['EXCURSION_ENVIRONMENT','EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED','EXCURSION_REVIEWED_IDENTITY_READY','EXCURSION_QUO_INBOUND_ENABLED','EXCURSION_LEGACY_PROFILE_FENCED']){
  const env={...f.env,[k]:'false'};assert.equal(productionRiderAuthReady(env),false);await assert.rejects(createProductionRiderAuth({...f.config,env}));
 }
 for(const k of ['loadExistingProfile','authenticateOwner','resolveClientKey','phoneKeySecret'])await assert.rejects(createProductionRiderAuth({...f.config,[k]:undefined}));
});
test('public login accepts only signed inbound proof for reviewed canonical identity; drift and logout revoke access',async()=>{
 const f=fixture(),auth=await createProductionRiderAuth(f.config);
 const get=(route,cookie='')=>new Request(origin+route,{headers:{Cookie:cookie}});
 const review=(id,p)=>auth.approveExisting(f.post('/secure-admin/rider-identity-review',{}),{riderId:id,verifiedContactPhone:p,contactVerified:true});
 await assert.rejects(review('rider-first',phone));f.owner();
 assert.deepEqual(await review('rider-first',phone),{status:'approved'});assert.deepEqual(await review('rider-second',other),{status:'approved'});
 assert.equal((await auth.fetch(get('/'))).status,404);
 assert.equal((await auth.fetch(f.post('/secure-admin/rider-identity-review',{}))).status,404);
 assert.match(await (await auth.fetch(get(path))).text(),/\/secure-rider\/login\/inbound-login.js/);
 const script=await (await auth.fetch(get(path+'/inbound-login.js'))).text();assert.match(script,/\/secure-rider\/login\/inbound\/begin/);assert.doesNotThrow(()=>new Function(script));
 assert.equal((await auth.fetch(f.post(path+'/inbound/begin',{phone},'https://evil.test'))).status,404);
 assert.equal((await auth.fetch(f.post(path+'/inbound/begin',{phone,riderId:'rider-second'}))).status,401);
 async function login(p){
  const b=await (await auth.fetch(f.post(path+'/inbound/begin',{phone:p}))).json();
  assert.equal((await auth.fetch(await f.signed(b.message,p,true))).status,401);
  assert.equal((await auth.fetch(f.post(path+'/inbound/finish',{phone:p,browserToken:b.browserToken}))).status,401);
  assert.equal((await auth.fetch(await f.signed(b.message,p===phone?other:phone))).status,204);
  assert.equal((await auth.fetch(f.post(path+'/inbound/finish',{phone:p,browserToken:b.browserToken}))).status,401);
  assert.equal((await auth.fetch(await f.signed(b.message,p))).status,204);
  const r=await auth.fetch(f.post(path+'/inbound/finish',{phone:p,browserToken:b.browserToken}));assert.equal(r.status,200);
  assert.match(r.headers.get('Set-Cookie'),/Secure; HttpOnly; SameSite=Strict/);
  assert.equal((await auth.fetch(f.post(path+'/inbound/finish',{phone:p,browserToken:b.browserToken}))).status,401);
  return r.headers.get('Set-Cookie').split(';')[0];
 }
 const first=await login(phone),second=await login(other);
 assert.deepEqual(await auth.authenticate(get(path,first)),{id:'rider-first',role:'rider'});
 assert.deepEqual(await auth.authenticate(get(path,second)),{id:'rider-second',role:'rider'});
 assert.deepEqual(await (await auth.fetch(get('/secure-rider/identity',second))).json(),{riderId:'rider-second'});
 assert.equal((await auth.fetch(get('/secure-rider/identity?riderId=rider-first',second))).status,404);
 assert.equal((await auth.fetch(get('/secure-rider/identity'))).status,401);
 assert.equal(await auth.authenticate(new Request('https://different.test/',{headers:{Cookie:second}})),null);
 const renew=path+'/inbound/renew';
 assert.equal((await auth.fetch(f.post(renew,{}))).status,401);
 assert.equal((await auth.fetch(f.post(renew,{},'https://evil.test',second))).status,404);
 assert.equal((await auth.fetch(f.post(renew,{riderId:'rider-first'},origin,second))).status,401);
 f.advance(29*86400000);
 const renewed=await auth.fetch(f.post(renew,{},origin,second));
 assert.equal(renewed.status,200);
 assert.match(renewed.headers.get('Set-Cookie'),/Max-Age=2592000/);
 const renewedCookie=renewed.headers.get('Set-Cookie').split(';')[0];
 f.advance(2*86400000);
 assert.deepEqual(await auth.authenticate(get(path,renewedCookie)),{id:'rider-second',role:'rider'});
 assert.equal(await auth.authenticate(get(path,first)),null);
 assert.equal((await auth.fetch(f.post(renew,{},origin,first))).status,401);
 assert.equal((await auth.fetch(f.post(path+'/inbound/logout',{},origin,renewedCookie))).status,200);
 assert.equal((await auth.fetch(f.post(renew,{},origin,renewedCookie))).status,401);
 f.profiles.set('rider-first',{riderId:'rider-first',phone:business});
 assert.equal(await auth.authenticate(get(path,first)),null);
 assert.equal(await auth.authenticate(get(path,second)),null);
 f.env.EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED='false';
 assert.equal((await auth.fetch(get(path))).status,404);assert.equal(await auth.authenticate(get(path,first)),null);
});
test('unreviewed canonical profile cannot finish even after genuine signed SMS',async()=>{
 const f=fixture(),auth=await createProductionRiderAuth(f.config);
 const b=await (await auth.fetch(f.post(path+'/inbound/begin',{phone}))).json();
 assert.equal((await auth.fetch(await f.signed(b.message))).status,204);
 assert.equal((await auth.fetch(f.post(path+'/inbound/finish',{phone,browserToken:b.browserToken}))).status,401);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM rider_sessions').get().n,0);
});

test('reviewed production phone session gates owned standard bookings and never trusts caller identity',async()=>{
 const f=fixture();f.owner();
 Object.assign(f.env,{EXCURSION_TRANSACTIONAL_PROFILE_READY:'true',EXCURSION_STANDARD_BOOKINGS_READY:'true',EXCURSION_SHARED_DISPATCH_READY:'true',EXCURSION_LEGACY_BOOKINGS_FENCED:'true',EXCURSION_STANDARD_DRIVER_READY:'true',EXCURSION_STANDARD_MANUAL_READY:'true',EXCURSION_STANDARD_FALLBACK_READY:'true',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_STANDARD_SETTLEMENT_READY:'true',EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENTS_READY:'true'});
 const calls=[];
 const records=[{id:'first',status:'REQUESTED',rider:{riderId:'rider-first',partySize:1},pickup:{address:'A'},dropoff:{address:'B'}},{id:'second',status:'REQUESTED',rider:{riderId:'rider-second',partySize:1},pickup:{address:'C'},dropoff:{address:'D'}}];
 const auth=await createProductionRiderAuth({...f.config,standardBookingAdapter:{readOwned:async(actor,id)=>{calls.push(['read',actor,id]);return records.find(r=>r.id===id)},listOwned:async actor=>{calls.push(['list',actor]);return records},requestOwned:async()=>({status:'conflict'}),cancelOwned:async(actor,id)=>{calls.push(['cancel',actor,id]);return {status:id==='first'?'cancelled':'not_found'}}}});
 const route='/secure-rider/bookings';
 const get=(p,c='')=>new Request(origin+p,{headers:{Cookie:c}});
 assert.equal((await auth.fetch(get(route))).status,401);
 await auth.approveExisting(f.post('/secure-admin/rider-identity-review',{}),{riderId:'rider-first',verifiedContactPhone:phone,contactVerified:true});
 const b=await (await auth.fetch(f.post(path+'/inbound/begin',{phone}))).json();
 assert.equal((await auth.fetch(await f.signed(b.message,phone))).status,204);
 const res=await auth.fetch(f.post(path+'/inbound/finish',{phone,browserToken:b.browserToken}));
 const cookie=res.headers.get('Set-Cookie').split(';')[0];
 const list=await (await auth.fetch(get(route,cookie))).json();assert.deepEqual(list.map(x=>x.id),['first']);
 assert.equal((await auth.fetch(get(route+'?id=second',cookie))).status,404);
 assert.equal((await auth.fetch(f.post(route+'?id=first',{action:'cancel',riderId:'rider-second'},origin,cookie))).status,400);
 assert.equal((await auth.fetch(f.post(route+'?id=first',{action:'cancel'},origin,cookie))).status,200);
 f.env.EXCURSION_LEGACY_BOOKINGS_FENCED='false';
 assert.equal((await auth.fetch(get(route,cookie))).status,404);
 assert.deepEqual(calls,[['list','rider-first'],['read','rider-first','second'],['cancel','rider-first','first']]);
});


test('Quo preflight is explicitly gated, verifies signatures, never composes rider auth, and yields to operational auth',async()=>{
 const f=fixture(),message='BRC VERIFY '+'a'.repeat(32),env={...f.env,EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED:'false'};
 assert.equal(await productionQuoPreflight(await f.signed(message),env,f.config.now),null);
 env.EXCURSION_QUO_PREFLIGHT_ENABLED='true';
 assert.equal((await productionQuoPreflight(await f.signed(message),env,f.config.now)).status,204);
 assert.equal((await productionQuoPreflight(await f.signed(message,phone,true),env,f.config.now)).status,401);
 assert.equal((await productionQuoPreflight(new Request(origin+hook),env,f.config.now)).status,404);
 assert.equal(await productionQuoPreflight(new Request(origin+path),env,f.config.now),null);
 assert.equal(await productionQuoPreflight(await f.signed(message),{...env,EXCURSION_ENVIRONMENT:'staging'},f.config.now),null);
 assert.equal(await productionQuoPreflight(await f.signed(message),{...env,EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED:'true'},f.config.now),null);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM sqlite_master').get().n,0);
});

async function freshFixture({enabled=true,wrongDigest=false,failFirstSeed=false}={}){
 const f=fixture(),legacy=[...f.profiles.values()].map(p=>({...p})),rows=new Map(legacy.map(p=>['profile:'+p.riderId,JSON.stringify(p)]));
 const seeds=[];let failure=failFirstSeed;
 Object.assign(f.env,{EXCURSION_NEW_RIDER_ENROLLMENT_ENABLED:String(enabled),EXCURSION_TRANSACTIONAL_PROFILE_READY:'true',EXCURSION_MIGRATION_PROFILE_DIGEST:wrongDigest?'a'.repeat(64):await profileSnapshotDigest(legacy),
  LEGACY_PROFILE_SOURCE:{list:async()=>({keys:[...rows.keys()].map(name=>({name})),list_complete:true}),get:async keys=>Array.isArray(keys)?new Map(keys.map(k=>[k,rows.get(k)])):rows.get(keys)},
  RIDER_PROFILE_PRIVATE:{getByName:id=>({read:async()=>f.profiles.get(id)??null,seed:async(key,p)=>{assert.equal(key,id);seeds.push(id);if(failure){failure=false;throw Error('temporary failure')}if(f.profiles.has(id))throw Error('already seeded');f.profiles.set(id,p);return {ok:true}}})}
 });
 const auth=await createProductionRiderAuth(f.config);
 const begin=async p=>(await (await auth.fetch(f.post(path+'/inbound/begin',{phone:p}))).json());
 const finish=async(p,b)=>auth.fetch(f.post(path+'/inbound/finish',{phone:p,browserToken:b.browserToken}));
 async function verified(p){const b=await begin(p);assert.equal((await auth.fetch(await f.signed(b.message,p))).status,204);const res=await finish(p,b);f.advance(16*60000);return {res,b}}
 return {...f,auth,begin,finish,verified,seeds,rows};
}
const freshPhone='+12025550103';
test('fresh enrollment requires signed browser proof and never claims an unreviewed legacy phone',async()=>{
 const f=await freshFixture();f.owner();
 assert.equal(await f.auth.resolveReviewedPhone(freshPhone),null);assert.equal(f.seeds.length,0);
 const b=await f.begin(freshPhone);assert.equal((await f.finish(freshPhone,b)).status,401);assert.equal(f.seeds.length,0);
 assert.equal((await f.auth.fetch(await f.signed(b.message,freshPhone,true))).status,401);
 assert.equal((await f.auth.fetch(await f.signed(b.message,other))).status,204);
 assert.equal((await f.finish(freshPhone,b)).status,401);assert.equal(f.seeds.length,0);
 assert.equal((await f.auth.fetch(await f.signed(b.message,freshPhone))).status,204);
 const res=await f.finish(freshPhone,b);assert.equal(res.status,200);
 const cookie=res.headers.get('Set-Cookie').split(';')[0],actor=await f.auth.authenticate(new Request(origin+path,{headers:{Cookie:cookie}}));
 assert.match(actor.id,/^rider-new-/);assert.deepEqual(f.seeds,[actor.id]);assert.equal(f.profiles.get(actor.id).phone,freshPhone);assert.equal(f.profiles.get(actor.id).name,'');
 assert.equal((await f.finish(freshPhone,b)).status,401);f.advance(16*60000);
 assert.equal((await f.verified(phone)).res.status,401);assert.equal(f.seeds.length,1);
 assert.equal(f.profiles.get('rider-first').phone,phone);
 const again=await f.verified(freshPhone);assert.equal(again.res.status,200);assert.equal(f.seeds.length,1);
 assert.deepEqual(await f.auth.authenticate(new Request(origin+path,{headers:{Cookie:again.res.headers.get('Set-Cookie').split(';')[0]}})),actor);
});
test('fresh enrollment denies disabled configuration, incomplete or changed fenced inventory, and retries a failed seed without duplicate IDs',async()=>{
 for(const opts of [{enabled:false},{wrongDigest:true}]){
  const f=await freshFixture(opts);assert.equal((await f.verified(freshPhone)).res.status,401);assert.equal(f.seeds.length,0);
 }
 const stale=await freshFixture();stale.rows.delete('profile:rider-first');assert.equal((await stale.verified(freshPhone)).res.status,401);assert.equal(stale.seeds.length,0);
 const retry=await freshFixture({failFirstSeed:true});assert.equal((await retry.verified(freshPhone)).res.status,401);assert.equal(retry.profiles.size,2);
 assert.equal((await retry.verified(freshPhone)).res.status,200);assert.equal(retry.profiles.size,3);assert.equal(retry.seeds[0],retry.seeds[1]);
});
