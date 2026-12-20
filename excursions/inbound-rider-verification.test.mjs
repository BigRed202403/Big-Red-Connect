import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {InboundRiderChallenges,createInboundRiderVerification} from './inbound-rider-verification.mjs';
import {createQuoInboundWebhook} from './quo-inbound-webhook.mjs';
import {createRiderSessions} from './rider-session.mjs';
const origin='https://example.test',businessPhone='+12025550100',phone='+12025550101',other='+12025550102',client='a'.repeat(64);
const keyBytes=new Uint8Array(32).fill(42), secret='whsec_'+Buffer.from(keyBytes).toString('base64');
function fixture(){
 let t=Date.parse('2026-12-19T22:00:00Z'),allow=true,lookup=true;
 const db=new DatabaseSync(':memory:');
 const sql={exec:(query,...args)=>({toArray:()=>db.prepare(query).all(...args)})};
 // Workerd sql.exec executes immediately; emulate that here.
 sql.exec=(query,...args)=>{const rows=db.prepare(query).all(...args);return {toArray:()=>rows}};
 const storage={sql,transactionSync:fn=>{db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}};
 const store=new InboundRiderChallenges({storage});
 const options={environment:'staging',enabled:true,store,limiter:{reserve:async()=>allow},resolveExistingRider:async p=>lookup?{riderId:'rider-test',phone:p}:null,phoneKeySecret:new Uint8Array(32).fill(3),businessPhone,now:()=>t};
 return {options,db,now:()=>t,advance:ms=>t+=ms,deny:()=>allow=false,unreview:()=>lookup=false};
}
async function setup(){
 const f=fixture(),proof=await createInboundRiderVerification(f.options);
 const hookOptions={environment:'staging',enabled:true,secret,origin,orgId:'ORexample',inboxId:'PNexample',businessPhone,acceptVerifiedMessage:proof.acceptVerifiedMessage,now:f.now};
 const hook=await createQuoInboundWebhook(hookOptions);
 const begin=()=>proof.begin({phone},client);
 function event(message){return {id:'EVtest',apiVersion:'2026-03-30',createdAt:new Date(f.now()).toISOString(),type:'message.received',data:{context:{orgId:'ORexample',phoneNumberId:'PNexample',senderIdentifier:phone,recipientIdentifiers:[businessPhone]},resource:{id:'ACtest',direction:'incoming',status:'received',media:[],text:message,createdAt:new Date(f.now()).toISOString()}}}}
 const request=async(e,{stamp=Math.floor(f.now()/1000),tamper=false,route='/webhooks/quo/inbound-verification',body:raw}={})=>{
  const body=raw??JSON.stringify(e),id='delivery-test',key=await crypto.subtle.importKey('raw',keyBytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(id+'.'+stamp+'.'+body))).toString('base64');
  return new Request(origin+route,{method:'POST',headers:{'Content-Type':'application/json','webhook-id':id,'webhook-timestamp':String(stamp),'webhook-signature':'v1,'+sig},body:tamper?body+' ':body})
 };
 const deliver=async(e,opts)=>hook(await request(e,opts));
 return {...f,proof,hookOptions,hook,begin,event,deliver,request};
}
test('signed inbound text creates one browser-bound session, not an outbound SMS',async()=>{
 const f=await setup(),b=await f.begin(),sessionsMap=new Map();
 assert.match(b.message,/^BRC VERIFY [a-f0-9]{32}$/);assert.equal(b.recipient,businessPhone);assert.notEqual(b.browserToken,b.message.slice(11));
 const sessions=createRiderSessions({origin,store:{create:async(k,v)=>sessionsMap.set(k,v),get:async k=>sessionsMap.get(k),delete:async k=>sessionsMap.delete(k)},consumeVerifiedProof:f.proof.consumeVerifiedProof,now:f.now});
 await assert.rejects(sessions.issue({phone,browserToken:b.browserToken}));
 assert.equal((await f.deliver(f.event(b.message))).status,204);
 await assert.rejects(sessions.issue({phone,browserToken:'b'.repeat(64)}));
 const attempts=await Promise.allSettled([sessions.issue({phone,browserToken:b.browserToken}),sessions.issue({phone,browserToken:b.browserToken})]);
 assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
 const {setCookie}=attempts.find(x=>x.status==='fulfilled').value;assert.match(setCookie,/HttpOnly; SameSite=Strict/);
 const req=new Request(origin,{headers:{Cookie:setCookie.split(';')[0]}});assert.deepEqual(await sessions.authenticate(req),{id:'rider-test',role:'rider'});
 assert.equal((await f.deliver(f.event(b.message))).status,204);
 await assert.rejects(sessions.issue({phone,browserToken:b.browserToken}));
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM inbound_rider_challenges').all()).includes(phone),false);
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM inbound_rider_challenges').all()).includes(b.browserToken),false);
});
test('invalid signature, stale signature and untrusted message metadata cannot verify',async()=>{
 const f=await setup(),b=await f.begin(),e=f.event(b.message);
 assert.equal((await f.deliver(e,{tamper:true})).status,401);
 assert.equal((await f.deliver(e,{stamp:Math.floor(f.now()/1000)-301})).status,401);
 for(const change of [
  x=>x.data.context.senderIdentifier=other,x=>x.data.context.orgId='ORother',x=>x.data.context.phoneNumberId='PNother',
  x=>x.data.context.recipientIdentifiers.push(other),x=>x.data.resource.direction='outgoing',x=>x.data.resource.status='sent',
  x=>x.data.resource.media.push({url:'https://example.test'}),x=>x.data.resource.text+='!',x=>x.apiVersion='v4',
  x=>x.data.resource.createdAt=new Date(f.now()-1).toISOString()
 ]){const x=structuredClone(e);change(x);assert.equal((await f.deliver(x)).status,204);assert.equal(await f.proof.consumeVerifiedProof({phone,browserToken:b.browserToken}),null)}
 assert.equal((await f.deliver(e,{route:'/other'})).status,404);
 assert.equal((await f.deliver(e,{body:'x'.repeat(65537)})).status,413);
 assert.equal((await f.deliver(e)).status,204);assert.deepEqual(await f.proof.consumeVerifiedProof({phone,browserToken:b.browserToken}),{riderId:'rider-test'});
});
test('expiry, rate limits, wrong browser phone and unreviewed profiles fail closed',async()=>{
 const f=await setup(),b=await f.begin();f.advance(300000);await f.deliver(f.event(b.message));assert.equal(await f.proof.consumeVerifiedProof({phone,browserToken:b.browserToken}),null);
 const c=await f.begin();await f.deliver(f.event(c.message));assert.equal(await f.proof.consumeVerifiedProof({phone:other,browserToken:c.browserToken}),null);
 f.unreview();assert.equal(await f.proof.consumeVerifiedProof({phone,browserToken:c.browserToken}),null);
 f.deny();await assert.rejects(f.begin());
});
test('production or disabled configuration refuses to initialize',async()=>{
 const f=await setup();await assert.rejects(createInboundRiderVerification({...f.options,environment:'production'}));await assert.rejects(createInboundRiderVerification({...f.options,enabled:false}));await assert.rejects(createQuoInboundWebhook({...f.hookOptions,environment:'production'}));await assert.rejects(createQuoInboundWebhook({...f.hookOptions,secret:'bad'}));
});
test('owner-only host rejects cross-origin and verifies signed inbound through session interface',async()=>{
 const {createInboundRiderHost}=await import('./inbound-rider-host.mjs'),f=await setup(),sessionsMap=new Map();
 const sessions=createRiderSessions({origin,store:{create:async(k,v)=>sessionsMap.set(k,v),get:async k=>sessionsMap.get(k),delete:async k=>sessionsMap.delete(k)},consumeVerifiedProof:f.proof.consumeVerifiedProof,now:f.now});
 let owner=false;
 const host=createInboundRiderHost({environment:'staging',enabled:true,origin,login:f.proof,sessions,authenticateOwner:async()=>owner?{role:'owner'}:null,resolveClientKey:async()=>client});
 const post=(path,data,source=origin)=>host(new Request(origin+path,{method:'POST',headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(data)}));
 assert.equal((await host(new Request(origin))).status,404);owner=true;
 assert.equal((await post('/inbound/begin',{phone},'https://evil.test')).status,404);
 assert.equal((await post('/inbound/begin',{phone,riderId:'rider-other'})).status,401);
 const page=await host(new Request(origin));assert.match(await page.text(),/Only send a verification text you requested/);
 const response=await post('/inbound/begin',{phone});assert.equal(response.status,200);assert.match(response.headers.get('Cache-Control'),/no-store/);
 const b=await response.json(),proof={phone,browserToken:b.browserToken};
 assert.equal((await post('/inbound/finish',proof)).status,401);
 await f.deliver(f.event(b.message));const signed=await post('/inbound/finish',proof);assert.equal(signed.status,200);assert.match(signed.headers.get('Set-Cookie'),/HttpOnly/);
 assert.equal((await post('/inbound/finish',proof)).status,401);
});
test('existing private fixture composition admits only configured owner test phone and keeps webhook gated',async()=>{
 const {createInboundFixture,routeInboundFixture,routeQuoStagingIngress,INBOUND_OBJECT}=await import('./inbound-phone-staging.mjs');
 const db=new DatabaseSync(':memory:'),sql={exec:(query,...args)=>{const rows=db.prepare(query).all(...args);return {toArray:()=>rows}}};
 const storage={sql,transactionSync:fn=>{db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const env={EXCURSION_ENVIRONMENT:'staging',PHONE_FIXTURE_ENABLED:'true',PHONE_INBOUND_ENABLED:'true',PHONE_FIXTURE_ORIGIN:origin,EXCURSION_STAGING_ORIGIN:'https://staging.example.test',PHONE_INBOUND_TEST_PHONE:phone,QUO_BUSINESS_PHONE:businessPhone,EXCURSION_ADMIN_ENABLED:'true',EXCURSION_OWNER_EMAIL:'owner@example.test',EXCURSION_ACCESS_AUD:'test-aud'};
 const f=await createInboundFixture({ctx:{storage},env,now:()=>Date.parse('2026-12-19T22:00:00Z')});
 env.PHONE_FIXTURE_PRIVATE={getByName:n=>{assert.equal(n,INBOUND_OBJECT);return {fetch:f.fetch}}};
 const ownerCtx={access:{aud:'test-aud',getIdentity:async()=>({email:'owner@example.test'})}};
 const post=(path,data)=>new Request(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
 assert.equal((await routeInboundFixture(post('/inbound/begin',{phone}),env,{})).status,404);
 assert.equal((await routeInboundFixture(post('/inbound/begin',{phone:other}),env,ownerCtx)).status,401);
 const b=await (await routeInboundFixture(post('/inbound/begin',{phone}),env,ownerCtx)).json();assert.equal(b.recipient,businessPhone);
 assert.equal(await f.acceptVerifiedMessage({phone:other,message:b.message,eventAt:Date.parse('2026-12-19T22:00:00Z')}),false);
 assert.equal(await f.acceptVerifiedMessage({phone,message:b.message,eventAt:Date.parse('2026-12-19T22:00:00Z')}),true);
 const result=await routeInboundFixture(post('/inbound/finish',{phone,browserToken:b.browserToken}),env,ownerCtx);assert.equal(result.status,200);
 assert.equal((await routeQuoStagingIngress(new Request('https://staging.example.test/webhooks/quo/inbound-verification',{method:'POST'}),env)).status,404);
});

test('abandoned verification request is rate-limited, then a fresh request works without weakening proof',async()=>{
 const {createInboundFixture}=await import('./inbound-phone-staging.mjs');
 const db=new DatabaseSync(':memory:'),sql={exec:(query,...args)=>{const rows=db.prepare(query).all(...args);return {toArray:()=>rows}}};
 const storage={sql,transactionSync:fn=>{db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 let t=Date.parse('2026-12-19T22:00:00Z');
 const env={EXCURSION_ENVIRONMENT:'staging',PHONE_FIXTURE_ENABLED:'true',PHONE_INBOUND_ENABLED:'true',PHONE_FIXTURE_ORIGIN:origin,EXCURSION_STAGING_ORIGIN:'https://staging.example.test',PHONE_INBOUND_TEST_PHONE:phone,QUO_BUSINESS_PHONE:businessPhone};
 const f=await createInboundFixture({ctx:{storage},env,now:()=>t});
 const post=(path,data)=>f.fetch(new Request(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)}));
 const abandoned=await (await post('/inbound/begin',{phone})).json();
 const denied=await post('/inbound/begin',{phone});assert.equal(denied.status,429);assert.match(await denied.text(),/temporarily limited/);
 assert.equal((await post('/inbound/begin',{phone:other})).status,401);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM phone_verification_starts').get().n,1);
 t+=60000;
 const fresh=await (await post('/inbound/begin',{phone})).json();assert.notEqual(fresh.browserToken,abandoned.browserToken);assert.notEqual(fresh.message,abandoned.message);
 assert.equal(await f.acceptVerifiedMessage({phone,message:fresh.message,eventAt:t}),true);
 assert.equal((await post('/inbound/finish',{phone,browserToken:abandoned.browserToken})).status,401);
 assert.equal((await post('/inbound/finish',{phone,browserToken:fresh.browserToken})).status,200);
 const script=await (await f.fetch(new Request(origin+'/inbound-login.js'))).text();assert.match(script,/e.status===429/);assert.match(script,/Wait at least one minute/);
});
