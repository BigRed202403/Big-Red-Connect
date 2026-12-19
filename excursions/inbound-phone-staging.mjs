// Isolated owner-only acceptance composition. No real customer profiles or
// outgoing messages. Reuse private fixture SQLite binding under a new object name.
import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
import {normalizeRiderPhone} from './verified-phone-login.mjs';
import {PhoneVerificationRateLimiter} from './phone-verification-rate-limiter.mjs';
import {InboundRiderChallenges,createInboundRiderVerification} from './inbound-rider-verification.mjs';
import {ReviewedRiderIdentityRegistry,createReviewedRiderIdentityService,createReviewedRiderSessionGuard} from './reviewed-rider-identity.mjs';
import {RiderSessionStore} from './rider-session-store.mjs';
import {createRiderSessions} from './rider-session.mjs';
import {createInboundRiderHost} from './inbound-rider-host.mjs';
import {createQuoInboundWebhook} from './quo-inbound-webhook.mjs';
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store'}});
const fixtureId='rider-synthetic-inbound-fixture';
export const INBOUND_OBJECT='inbound-phone-v1';
const routes=new Set(['/','/inbound-login.css','/inbound-login.js','/inbound/begin','/inbound/finish','/inbound/session','/inbound/logout']);
function config(env){
 const origin=env?.PHONE_FIXTURE_ORIGIN,p=env?.PHONE_INBOUND_TEST_PHONE,businessPhone=env?.QUO_BUSINESS_PHONE;
 try{if(env?.EXCURSION_ENVIRONMENT!=='staging'||env.PHONE_FIXTURE_ENABLED!=='true'||env.PHONE_INBOUND_ENABLED!=='true'||typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||!env.EXCURSION_STAGING_ORIGIN||origin===env.EXCURSION_STAGING_ORIGIN||typeof p!=='string'||normalizeRiderPhone(p)!==p||typeof businessPhone!=='string'||normalizeRiderPhone(businessPhone)!==businessPhone||p===businessPhone)return null;return {origin,p,businessPhone}}catch{return null}
}
export function eligibleInboundFixture(req,env,allowQuery=false){
 const c=config(env),u=new URL(req.url),site=req.headers.get('Sec-Fetch-Site'),from=req.headers.get('Origin');
 return !!c&&u.origin===c.origin&&(!u.search||(allowQuery&&req.method==='GET'&&u.pathname==='/'))&&routes.has(u.pathname)&&(site!=='cross-site'||req.method==='GET'&&u.pathname==='/'&&req.headers.get('Sec-Fetch-Mode')==='navigate')&&(from===null||from===c.origin);
}
export async function routeInboundFixture(req,env,ctx){
 if(!eligibleInboundFixture(req,env,true)||!env.PHONE_FIXTURE_PRIVATE)return hidden();
 const owner=await createStagingOwnerAuthenticator({ctx,env})();
 if(owner?.role!=='owner')return hidden();
 if(new URL(req.url).search)return new Response(null,{status:303,headers:{'Cache-Control':'no-store',Location:'/'}});
 try{return await env.PHONE_FIXTURE_PRIVATE.getByName(INBOUND_OBJECT).fetch(req)}catch{return hidden()}
}
export async function createInboundFixture({ctx,env,now=Date.now}={}){
 const c=config(env);if(!c||!ctx?.storage?.sql)throw Error('Fixture unavailable');
 const {origin,p,businessPhone}=c,sql=ctx.storage.sql;
 sql.exec('CREATE TABLE IF NOT EXISTS inbound_fixture_key (id INTEGER PRIMARY KEY CHECK(id=1), secret TEXT NOT NULL)');
 let raw=sql.exec('SELECT secret FROM inbound_fixture_key WHERE id=1').toArray()[0]?.secret;
 if(!raw){raw=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');sql.exec('INSERT INTO inbound_fixture_key VALUES(1,?)',raw)}
 const secret=Uint8Array.from(raw.match(/../g),x=>parseInt(x,16));
 const identities=await createReviewedRiderIdentityService({environment:'staging',origin,phoneKeySecret:secret,registry:new ReviewedRiderIdentityRegistry(ctx),loadExistingProfile:async id=>id===fixtureId?{riderId:id,phone:p}:null,authenticateOwner:async()=>({id:'fixture-bootstrap',role:'owner'})});
 await identities.approveExisting(new Request(origin+'/secure-admin/rider-identity-review',{method:'POST',headers:{Origin:origin}}),{riderId:fixtureId,verifiedContactPhone:p,contactVerified:true});
 const verification=await createInboundRiderVerification({environment:'staging',enabled:true,store:new InboundRiderChallenges(ctx),limiter:new PhoneVerificationRateLimiter(ctx),resolveExistingRider:identities.resolveExistingRider,phoneKeySecret:secret,businessPhone,now});
 const login={begin:async(input,key)=>{if(normalizeRiderPhone(input?.phone)!==p)throw Error('Fixture unavailable');return verification.begin(input,key)}};
 const sessions=createRiderSessions({store:new RiderSessionStore(ctx),consumeVerifiedProof:verification.consumeVerifiedProof,origin,now,ttlMs:900000});
 const guarded=createReviewedRiderSessionGuard({sessions,identities});
 // Actual owner Access is checked by the outer Worker before DO fetch. No public DO route.
 const host=createInboundRiderHost({environment:'staging',enabled:true,origin,login,sessions:{issue:sessions.issue,revoke:sessions.revoke,authenticate:guarded.authenticate},authenticateOwner:async()=>({role:'owner'}),resolveClientKey:async()=>('f'.repeat(64))});
 return {fetch:host,acceptVerifiedMessage:async msg=>msg?.phone===p?verification.acceptVerifiedMessage(msg):false};
}
// Mount only in existing excursion staging Worker. Secret verification occurs
// before a private cross-script DO RPC; unrelated real customer texts are ignored.
export async function routeQuoStagingIngress(req,env){
 if(env?.EXCURSION_ENVIRONMENT!=='staging'||env.EXCURSION_QUO_INBOUND_ENABLED!=='true'||!env.PHONE_INBOUND_PRIVATE)return hidden();
 try{
  const hook=await createQuoInboundWebhook({environment:'staging',enabled:true,secret:env.QUO_WEBHOOK_SECRET,origin:env.QUO_WEBHOOK_ORIGIN,orgId:env.QUO_ORG_ID,inboxId:env.QUO_INBOX_ID,businessPhone:env.QUO_BUSINESS_PHONE,acceptVerifiedMessage:msg=>env.PHONE_INBOUND_PRIVATE.getByName(INBOUND_OBJECT).acceptInboundMessage(msg)});
  return await hook(req);
 }catch{return hidden()}
}
