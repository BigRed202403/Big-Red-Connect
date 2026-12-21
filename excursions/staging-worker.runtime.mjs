import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {Miniflare} from 'miniflare';
const meta=JSON.parse(await readFile(new URL('./staging-worker-upload.json',import.meta.url),'utf8'));
const origin='https://isolated.example';
const hash=token=>createHash('sha256').update(token).digest('hex');
function runtime(t,{enabled=false,admin=false,manual=false,shared=false}={}){
 const vars=Object.fromEntries(meta.bindings.filter(b=>b.type==='plain_text').map(b=>[b.name,b.text]));
 if(enabled){vars.EXCURSION_RIDER_ENABLED='true';vars.EXCURSION_STAGING_ORIGIN=origin}
 if(admin)Object.assign(vars,{EXCURSION_ADMIN_ENABLED:'true',EXCURSION_SQUARE_SANDBOX_CHECK:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_ACCESS_AUD:'mock-aud',EXCURSION_OWNER_EMAIL:'owner@example.test'});
 if(manual)vars.EXCURSION_MANUAL_OWNER_ENABLED='true';
 if(shared)vars.EXCURSION_SHARED_LEDGER_ENABLED='true';
 const durableObjects=Object.fromEntries(meta.bindings.filter(b=>b.type==='durable_object_namespace').map(b=>[b.name,{className:b.class_name,useSQLite:meta.migrations.new_sqlite_classes.includes(b.class_name)}]));
 const mf=new Miniflare({modules:true,scriptPath:fileURLToPath(new URL('./'+meta.main_module,import.meta.url)),compatibilityDate:meta.compatibility_date,bindings:vars,durableObjects});
 t.after(()=>mf.dispose());return mf;
}
const send=(mf,path,{body,cookie,from=origin,site=origin}={})=>mf.dispatchFetch(site+path,{method:body===undefined?'GET':'POST',headers:{Origin:from,'Content-Type':'application/json','X-Role':'owner','X-Rider-Id':'alice',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
test('new isolated Worker upload defaults deny every route without live dependencies',async t=>{
 const mf=runtime(t);
 assert.equal(meta.bindings.every(b=>!b.script_name&&!b.namespace_id),true);
 assert.deepEqual(meta.bindings.filter(b=>b.type==='durable_object_namespace').map(b=>b.class_name).sort(),[...meta.migrations.new_sqlite_classes].sort());
 for(const path of ['/', '/secure-rider/session','/secure-rider/payment?id=ride','/secure-admin/rider-enrollment','/finance','/owned-rider-payment'])assert.equal((await send(mf,path)).status,404);
});
test('actual Worker runtime: one-use credentials, coordinator ownership and revoked sessions across isolated SQLite bindings',async t=>{
 const mf=runtime(t,{enabled:true}),now=Date.now();
 const coordinator=(await mf.getDurableObjectNamespace('RESERVATION_LOCK')).getByName('BIG_RED');
 const record=await coordinator.executeForRider({id:'ride',commandId:'create',action:'request',expectedRevision:0,input:{pickupMs:now+3600000,durationMinutes:60,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}},{id:'alice',role:'rider'},now);
 assert.equal(await record.ok,true);
 const proofs=await mf.getDurableObjectNamespace('RIDER_PROOFS'),enrollment=proofs.getByName('staging-enrollment-v1'),proof=proofs.getByName('staging-identity-proof-v1');
 const token=randomBytes(32).toString('hex'),other=randomBytes(32).toString('hex'),wrong=randomBytes(32).toString('hex');
 // Synthetic fixtures seeded exclusively through Miniflare's private bindings.
 await enrollment.create(hash(token),{riderId:'alice',expiresAt:now+300000});
 await enrollment.create(hash(other),{riderId:'bob',expiresAt:now+300000});
 await proof.create(hash(wrong),{riderId:'alice',expiresAt:now+300000});
 assert.equal((await send(mf,'/secure-rider/session',{body:{proof:wrong}})).status,401);
 assert.equal((await send(mf,'/secure-rider/session',{body:{proof:token},from:'https://wrong.example'})).status,403);
 const responses=await Promise.all([send(mf,'/secure-rider/session',{body:{proof:token}}),send(mf,'/secure-rider/session',{body:{proof:token}})]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,401]);
 const cookie=responses.find(r=>r.status===200).headers.get('Set-Cookie').split(';')[0];
 const read=await send(mf,'/secure-rider/payment?id=ride',{cookie});assert.equal(read.status,200);assert.equal((await read.json()).bookingId,'ride');
 const bob=await send(mf,'/secure-rider/session',{body:{proof:other}});assert.equal(bob.status,200);
 assert.equal((await send(mf,'/secure-rider/payment?id=ride',{cookie:bob.headers.get('Set-Cookie').split(';')[0]})).status,404);
 for(const path of ['/secure-admin/rider-enrollment','/finance','/rider-payment?id=ride','/owned-rider-payment','/'])assert.equal((await send(mf,path,{body:{riderId:'alice'},cookie})).status,404);
 assert.equal((await send(mf,'/secure-rider/logout',{body:{},cookie})).status,200);
 assert.equal((await send(mf,'/secure-rider/payment?id=ride',{cookie})).status,401);
});

test('actual runtime rejects forged owner headers when Access context is absent even with staging admin gate enabled',async t=>{
 const mf=runtime(t,{admin:true});
 const res=await mf.dispatchFetch(origin+'/secure-admin/staging-health',{headers:{'Cf-Access-Jwt-Assertion':'forged','Cf-Access-Authenticated-User-Email':'owner@example.test','X-Role':'owner'}});
 assert.equal(res.status,403);assert.equal(res.headers.get('Cache-Control'),'no-store');
 const probe=await mf.dispatchFetch(origin+'/secure-admin/square-sandbox-check',{method:'POST',headers:{Origin:origin,'Cf-Access-Authenticated-User-Email':'owner@example.test'}});
 assert.equal(probe.status,403);
});

test('separate synthetic phone Worker runtime defaults deny and requires actual Access, with no existing excursion binding',async t=>{
 const config=JSON.parse(await readFile(new URL('./synthetic-phone-fixture-upload.json',import.meta.url),'utf8'));
 assert.deepEqual(config.bindings.filter(b=>b.type==='durable_object_namespace').map(b=>b.name),['PHONE_FIXTURE_PRIVATE']);
 assert.equal(config.bindings.some(b=>b.script_name||b.namespace_id||b.type==='secret_text'),false);
 const vars=Object.fromEntries(config.bindings.filter(b=>b.type==='plain_text').map(b=>[b.name,b.text]));
 assert.equal(vars.PHONE_FIXTURE_ENABLED,'false');
 const make=bindings=>new Miniflare({modules:true,scriptPath:fileURLToPath(new URL('./'+config.main_module,import.meta.url)),compatibilityDate:config.compatibility_date,bindings,durableObjects:{PHONE_FIXTURE_PRIVATE:{className:'SyntheticPhoneFixture',useSQLite:true}}});
 const disabled=make(vars),enabled=make({...vars,PHONE_FIXTURE_ENABLED:'true',PHONE_FIXTURE_ORIGIN:origin,EXCURSION_STAGING_ORIGIN:'https://other.example',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_ACCESS_AUD:'mock-aud',EXCURSION_OWNER_EMAIL:'owner@example.test'});
 t.after(async()=>{await disabled.dispose();await enabled.dispose()});
 for(const mf of [disabled,enabled])for(const path of ['/','/login.js','/secure-rider/notification-identity','/begin','/verify','/logout']){
  const response=await mf.dispatchFetch(origin+path,{headers:{'Cf-Access-Jwt-Assertion':'forged','Cf-Access-Authenticated-User-Email':'owner@example.test','X-Role':'owner'}});
  assert.equal(response.status,404);
 }
});

// Private RPC tests exercise the actual Worker-local object, not a production binding.
test('manual excursion fixture actual runtime isolates owner commands and rejects forged HTTP owner headers',async t=>{
 const mf=runtime(t,{admin:true,manual:true,shared:true});
 const ns=await mf.getDurableObjectNamespace('RESERVATION_LOCK'),fixture=ns.getByName('owner-manual-excursion-fixture-v1'),normal=ns.getByName('BIG_RED');
 const owner={role:'owner',id:'owner@example.test'},id='excursion-manual-'+'a'.repeat(64),hash='b'.repeat(64),rider='rider-staging-manual-excursion-v1';
 const cmd={id,commandId:id+'-request',action:'request',expectedRevision:0,input:{acknowledged:true,pickupMs:Date.now()+86400000,durationMinutes:120,passengers:2,highDemand:false,pickupFeeCents:0,itinerary:{type:'destination',eventName:'Synthetic excursion',eventAddress:'Synthetic event address',pickup:'Synthetic pickup',dropoff:'Synthetic dropoff',stops:[],description:'Synthetic excursion · Synthetic event address',venueId:'custom'}}};
 const consent={method:'written',estimate:{estimatedTotalCents:12000,pickupFeeCents:0,minimumMinutes:60,policyVersion:'2026-12-17'}};
 await assert.rejects(async()=>normal.createManualExcursion(owner,rider,hash,cmd,consent));
 await assert.rejects(async()=>fixture.createManualExcursion({...owner,id:'wrong@example.test'},rider,hash,cmd,consent));
 assert.equal(await fixture.findManualExcursion(owner,id,hash),null);
 const first=await fixture.createManualExcursion(owner,rider,hash,cmd,consent);
 assert.equal(await first.status,'requested');assert.equal(await first.bookingId,id);
 const again=await fixture.createManualExcursion(owner,rider,hash,cmd,consent);assert.equal(await again.bookingId,id);
 const clash=await fixture.findManualExcursion(owner,id,'c'.repeat(64));assert.equal(await clash.status,'conflict');
 const approved=await fixture.manageFixturePayment({action:'approve',bookingId:id,commandId:'runtime-approve',expectedRevision:1},owner);
 assert.equal(approved.status,'awaiting_payment');assert.equal(approved.payment.collectibleCents,6000);
 const receipt=await fixture.manageFixturePayment({action:'manual',bookingId:id,commandId:'runtime-receipt',expectedRevision:2,purpose:'reservation',method:'cash',amountCents:6000,confirmedReceived:true},owner);
 assert.equal(receipt.status,'confirmed');assert.equal(receipt.payment.reservationPaidCents,6000);
 await assert.rejects(async()=>normal.manageFixturePayment({action:'read',bookingId:id},owner));
 assert.equal((await send(mf,'/secure-admin/excursions/manual-payments',{body:{action:'read',bookingId:id}})).status,401);
 assert.equal((await send(mf,'/secure-admin/excursions/manual-test')).status,401);
 const denied=await send(mf,'/secure-admin/excursions/manual',{body:{action:'quote',draft:{}}});
 assert.equal(denied.status,401);
 const disabled=runtime(t,{admin:true});assert.equal((await send(disabled,'/secure-admin/excursions/manual',{body:{}})).status,404);
});
