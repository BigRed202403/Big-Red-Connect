import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
import {createVerifiedPhoneLogin,normalizeRiderPhone} from './verified-phone-login.mjs';
import {PhoneVerificationChallenges} from './phone-verification-challenges.mjs';
import {PhoneVerificationRateLimiter} from './phone-verification-rate-limiter.mjs';
import {ReviewedRiderIdentityRegistry,createReviewedRiderIdentityService,createReviewedRiderSessionGuard} from './reviewed-rider-identity.mjs';
import {RiderSessionStore} from './rider-session-store.mjs';
import {createRiderSessions} from './rider-session.mjs';
import {createRiderNotificationIdentityHost} from './rider-notification-identity.mjs';

export const FIXTURE_PHONE='+14065550123',FIXTURE_RIDER='rider-synthetic-phone-fixture',FIXTURE_CODE='123456';
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const headers={'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"};
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{...headers,...extra}});
const asset=(s,type)=>new Response(s,{headers:{...headers,'Content-Type':type}});
const unavailable=()=>json({error:'Verification unavailable'},401);
const paths=new Set(['/','/login.js','/login.css','/begin','/verify','/secure-rider/notification-identity','/logout']);
export function fixtureOrigin(env){
 try{
  const origin=env?.PHONE_FIXTURE_ORIGIN;
  // Separate host is mandatory; never use the accepted excursion origin.
  if(env?.EXCURSION_ENVIRONMENT!=='staging'||env.PHONE_FIXTURE_ENABLED!=='true'||typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||!env.EXCURSION_STAGING_ORIGIN||origin===env.EXCURSION_STAGING_ORIGIN)return null;
  return origin;
 }catch{return null}
}
export function eligibleRequest(req,env,allowRootQuery=false){
 const origin=fixtureOrigin(env),u=new URL(req.url),site=req.headers.get('Sec-Fetch-Site'),from=req.headers.get('Origin');
 return !!origin&&u.origin===origin&&(!u.search||(allowRootQuery&&req.method==='GET'&&u.pathname==='/'))&&paths.has(u.pathname)&&(site!=='cross-site'||(req.method==='GET'&&u.pathname==='/'&&req.headers.get('Sec-Fetch-Mode')==='navigate'))&&(from===null||from===origin);
}
// All public entry points, including assets and logout, require actual Access context.
export async function routeSyntheticPhoneFixture(req,env,ctx){
 const hidden=()=>json({error:'not found'},404);
 if(!eligibleRequest(req,env,true)){
  const origin=fixtureOrigin(env),u=new URL(req.url);
  console.warn('phone-fixture: eligibility',!origin?'configuration':u.origin!==origin?'origin':u.search?'query':!paths.has(u.pathname)?'path':'navigation');
  return hidden();
 }
 const owner=await createStagingOwnerAuthenticator({ctx,env})();
 if(owner?.role!=='owner'){
  console.warn('phone-fixture: authorization',!ctx?.access?'missing-context':ctx.access.aud!==env.EXCURSION_ACCESS_AUD?'audience':'identity');
  return hidden();
 }
 // Access redirects can arrive with a query string. Never consume or relay it.
 // Only the authenticated root GET can redirect to the fixed canonical path.
 if(new URL(req.url).search)return new Response(null,{status:303,headers:{...headers,Location:'/'}});
 if(!env.PHONE_FIXTURE_PRIVATE){console.warn('phone-fixture: missing-private-binding');return hidden()}
 try{const result=await env.PHONE_FIXTURE_PRIVATE.getByName('synthetic-phone-v1').fetch(req);if(result.status===404)console.warn('phone-fixture: private-404');return result}catch{console.warn('phone-fixture: private-dispatch');return hidden()}
}
async function boundedJson(req,fields){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error('Invalid request');
 const reader=req.body.getReader(),chunks=[];let length=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;length+=value.byteLength;if(length>512){await reader.cancel();throw Error('Invalid request')}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==fields.length||!fields.every(k=>Object.hasOwn(body,k)&&typeof body[k]==='string'))throw Error('Invalid request');
 return body;
}
const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Big Red Connect | Staging login</title><link rel="stylesheet" href="/login.css"><main><h1>Big Red Connect</h1><p>Private staging test — synthetic rider only. No SMS or notification is sent.</p><form id="start"><label for="phone">Test phone number</label><input id="phone" type="tel" inputmode="tel" value="4065550123" readonly><button>Request test code</button></form><form id="check" hidden><label for="code">Test verification code (123456)</label><input id="code" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" maxlength="6" required><button>Verify and sign in</button><button type="button" id="restart">Start over</button></form><section id="signed" hidden><p>Verified synthetic rider session. Notification identity confirmed without contacting OneSignal.</p><button id="logout">Sign out</button></section><p id="status" role="status"></p></main><script src="/login.js" defer></script></html>`;
const css='*{box-sizing:border-box}body{background:#111;color:#fff;font:16px system-ui;margin:0}main{max-width:32rem;margin:auto;padding:24px}h1{color:#ff5555}form,label,input,button{display:block;width:100%;margin:12px 0}input,button{font:inherit;padding:14px;border-radius:8px;border:1px solid #888}button{background:#c71924;color:white;font-weight:bold;min-height:48px}button:disabled{opacity:.6}[hidden]{display:none!important}';
const js=`const $=id=>document.getElementById(id);let challenge=null;const phone=()=>$('phone').value;
async function post(path,body){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Request unavailable');return r.json()}
function status(s){$('status').textContent=s}
function signed(v){$('signed').hidden=!v;$('start').hidden=v;$('check').hidden=true;challenge=null;$('code').value=''}
async function identity(){const r=await fetch('/secure-rider/notification-identity',{cache:'no-store',credentials:'same-origin'});if(!r.ok)return false;const data=await r.json();return data.externalId==='rider-synthetic-phone-fixture'}
$('start').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{const r=await post('/begin',{phone:phone()});challenge=r.challenge;$('start').hidden=true;$('check').hidden=false;status('Enter the displayed test code.')}catch{status('Cannot start verification. Try again later.')}finally{b.disabled=false}};
$('check').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{await post('/verify',{phone:phone(),challenge,code:$('code').value});if(!await identity())throw Error();signed(true);status('Signed in.')}catch{status('Verification unsuccessful. Check the test code.');$('code').value=''}finally{b.disabled=false}};
$('restart').onclick=()=>{signed(false);status('Request a new test code after the cooldown.')};
$('logout').onclick=async()=>{try{await post('/logout',{});signed(false);status('Signed out.')}catch{status('Sign out unsuccessful. Try again.')}};
identity().then(v=>{if(v)signed(true)}).catch(()=>status('Unable to check session.'));
`;
// This service is exclusively for a new, private, synthetic SQLite namespace.
// It cannot resolve actual customer profiles or contact any payment/SMS/push provider.
export async function createSyntheticPhoneFixture({ctx,env,now=Date.now}={}){
 const origin=fixtureOrigin(env);
 if(!origin||!ctx?.storage?.sql)throw Error('Fixture unavailable');
 // Dedicated secret generated locally, persisted inside this private namespace.
 const sql=ctx.storage.sql;
 sql.exec('CREATE TABLE IF NOT EXISTS fixture_key (id INTEGER PRIMARY KEY CHECK(id=1), secret TEXT NOT NULL)');
 let secret=sql.exec('SELECT secret FROM fixture_key WHERE id=1').toArray()[0]?.secret;
 if(!secret){secret=hex(crypto.getRandomValues(new Uint8Array(32)));sql.exec('INSERT INTO fixture_key VALUES(1,?)',secret)}
 const key=Uint8Array.from(secret.match(/../g),v=>parseInt(v,16));
 const identities=await createReviewedRiderIdentityService({environment:'staging',origin,phoneKeySecret:key,registry:new ReviewedRiderIdentityRegistry(ctx),loadExistingProfile:async id=>id===FIXTURE_RIDER?{riderId:id,phone:FIXTURE_PHONE}:null,authenticateOwner:async()=>({id:'synthetic-fixture-bootstrap',role:'owner'})});
 // Internal bootstrap for the reserved fictional identity ONLY, not a real review endpoint.
 await identities.approveExisting(new Request(origin+'/secure-admin/rider-identity-review',{method:'POST',headers:{Origin:origin}}),{riderId:FIXTURE_RIDER,verifiedContactPhone:FIXTURE_PHONE,contactVerified:true});
 const challenges=new PhoneVerificationChallenges(ctx),store=new RiderSessionStore(ctx);
 const login=await createVerifiedPhoneLogin({phoneKeySecret:key,challenges,limiter:new PhoneVerificationRateLimiter(ctx),now,resolveExistingRider:identities.resolveExistingRider,provider:{
  async start({phone}){if(phone!==FIXTURE_PHONE)throw Error('Fixture unavailable');return {phone,reference:hex(crypto.getRandomValues(new Uint8Array(16))),status:'pending'}},
  async check({phone,reference,code}){return {phone,reference,status:phone===FIXTURE_PHONE&&code===FIXTURE_CODE?'approved':'pending'}}
 }});
 const sessions=createRiderSessions({store,consumeVerifiedProof:login.consumeVerifiedProof,origin,now,ttlMs:900000});
 const notification=createRiderNotificationIdentityHost({sessions:createReviewedRiderSessionGuard({sessions,identities}),origin});
 return async req=>{
  if(!eligibleRequest(req,env))return json({error:'not found'},404);
  const path=new URL(req.url).pathname;
  if(req.method==='GET'){
   if(path==='/')return asset(page,'text/html; charset=utf-8');
   if(path==='/login.js')return asset(js,'text/javascript; charset=utf-8');
   if(path==='/login.css')return asset(css,'text/css; charset=utf-8');
   if(path==='/secure-rider/notification-identity')return notification(req,{EXCURSION_ENVIRONMENT:'staging',EXCURSION_VERIFIED_NOTIFICATION_IDENTITY_ENABLED:'true'});
   return json({error:'method not allowed'},405);
  }
  if(req.method!=='POST'||!['/begin','/verify','/logout'].includes(path))return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  try{
   if(path==='/logout'){await boundedJson(req,[]);const r=await sessions.revoke(req);return json({ok:true},200,{'Set-Cookie':r.setCookie})}
   const body=await boundedJson(req,path==='/begin'?['phone']:['phone','challenge','code']);
   if(normalizeRiderPhone(body.phone)!==FIXTURE_PHONE)return unavailable();
   if(path==='/begin'){
    await challenges.pruneExpired(now());await store.pruneExpired(now());
    // One owner-only synthetic client; no caller headers or raw IP accepted.
    return json(await login.begin(body,'f'.repeat(64)));
   }
   const result=await sessions.issue(body);
   return json({ok:true},200,{'Set-Cookie':result.setCookie});
  }catch{return unavailable()}
 };
}
