import {createOperationalAdminHost} from './operational-app-host.mjs';
import {handleFixtureReview,handleFixtureApproval,handleFixtureDriverPage,handleFixtureTrip} from './staging-rider-request.mjs';
import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
import {diagnoseSquareSandboxLocation,sandboxFailureCodes} from './staging-square-probe.mjs';
import {SMOKE_NAME,smokeEnabled} from './staging-hosted-smoke.mjs';
import {demoPath,handleOwnerBookingDemo} from './staging-owner-booking-page.mjs';
import {auditEnabled} from './staging-reconciliation-audit.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {financialStatusPage} from './staging-financial-status-page.mjs';
import {riderFixturePath,handleRiderFixture} from './staging-rider-fixture.mjs';
import {MANUAL_EXCURSION_PATH,handleStagingManualExcursion} from './staging-manual-excursion.mjs';
import {SHARED_OWNER_PATH,handleStagingSharedPayment} from './staging-shared-payment.mjs';
import {SHARED_OWNER_PAGE,handleStagingManualPaymentPage} from './staging-manual-payment-page.mjs';
const financePath='/secure-admin/financial-automation';
const auditPath='/secure-admin/reconciliation-audit';
const smokePath='/secure-admin/square-hosted-smoke';
const smokeActions=['create','inspect','recover'];
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
// Some HTTP runtimes represent an empty POST as a stream rather than null.
async function isEmptyPost(request){
 const length=request.headers.get('Content-Length');
 if(length!==null&&length!=='0')return false;
 if(request.body===null)return true;
 let reader;
 try{
  reader=request.body.getReader();
  // Fail closed on any payload, stream anomaly, or excessive empty chunks.
  for(let i=0;i<4;i++){
   const {done,value}=await reader.read();
   if(done)return true;
   if(!(value instanceof Uint8Array)||value.byteLength!==0)return false;
  }
  return false;
 }catch{return false}
 finally{if(reader){try{await reader.cancel()}catch{}reader.releaseLock()}}
}
function sandboxTestPage(enabled){
 const nonce=crypto.randomUUID();
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Big Red Connect — Square Sandbox</title><style nonce="${nonce}">body{margin:0;padding:24px;background:#111;color:#fff;font:18px/1.5 system-ui,sans-serif}main{max-width:36rem;margin:0 auto}h1{font-size:1.7rem}button{background:#ba2026;color:white;font:inherit;padding:14px 20px;border:0;border-radius:8px;width:100%;font-weight:700}button:disabled{opacity:.6}#result{min-height:3em}</style></head><body><main><h1>Square Sandbox connectivity</h1><p>Administrator verified. This read-only test does not make a payment or create a customer.</p><button id="check" type="button" ${enabled?'':'disabled'}>Test Square Sandbox</button><p id="result" role="status" aria-live="polite">${enabled?'Ready to test.':'Test disabled.'}</p></main><script nonce="${nonce}">const button=document.getElementById('check'),result=document.getElementById('result');button.addEventListener('click',async()=>{button.disabled=true;result.textContent='Checking…';try{const r=await fetch('/secure-admin/square-sandbox-check',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store'});const data=await r.json();result.textContent=r.ok&&data.ok===true&&data.environment==='sandbox'?'PASS — Square Sandbox connected.':'FAIL — '+(r.status===503&&typeof data.reason==='string'&&/^[A-Z_]+$/.test(data.reason)?data.reason:'HTTP '+r.status)}catch{result.textContent='FAIL — Connection could not be verified.'}finally{button.disabled=false}});</script></body></html>`;
 return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`}});
}
function hostedSmokePage(){
 const nonce=crypto.randomUUID();
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Square Sandbox — Reservation test</title><style nonce="${nonce}">body{margin:0;padding:24px;background:#111;color:white;font:18px/1.5 system-ui,sans-serif}main{max-width:36rem;margin:auto}h1{font-size:1.7rem}button,a{box-sizing:border-box;display:block;background:#ba2026;color:white;text-align:center;font:inherit;font-weight:700;padding:14px;border:0;border-radius:8px;width:100%;margin:12px 0}button:disabled{opacity:.6}a[hidden]{display:none}</style></head><body><main><h1>Sandbox reservation payment</h1><p>Administrator verified. Create one fixed $60 simulated reservation checkout. No live funds, customer records in Big Red Connect, or real bookings. Do not enter real card or customer information.</p><button data-action="create">Create test checkout</button><a id="link" hidden target="_blank" rel="noopener noreferrer">Open Square Sandbox checkout</a><button data-action="inspect">Verify simulated payment</button><button data-action="recover">Recover an unresolved checkout</button><p id="result" role="status" aria-live="polite">Ready.</p></main><script nonce="${nonce}">const buttons=[...document.querySelectorAll('button')],result=document.getElementById('result'),link=document.getElementById('link');const messages={created:'Checkout created. Open Square Sandbox and follow its test controls.',verified:'PASS — simulated reservation payment verified.',pending:'Payment not completed yet.',review_required:'Review required. Recover an unresolved creation before retrying.',not_created:'Create the test checkout first.',not_pending:'No unresolved creation.',cancelled:'Test checkout cancelled.',unavailable:'Test unavailable.'};for(const button of buttons)button.addEventListener('click',async()=>{buttons.forEach(b=>b.disabled=true);result.textContent='Checking…';try{const r=await fetch('${smokePath}-'+button.dataset.action,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store'});const data=await r.json();if(!r.ok||!Object.hasOwn(messages,data.status))throw Error();link.hidden=true;link.removeAttribute('href');if(data.status==='created'){const u=new URL(data.url);if(u.origin!=='https://sandbox.square.link'||u.username||u.password||u.search||u.hash||!/^\\/u\\/[a-zA-Z0-9_-]+$/.test(u.pathname))throw Error();link.href=u.href;link.hidden=false}result.textContent=messages[data.status]}catch{result.textContent='Test unavailable; review required.'}finally{buttons.forEach(b=>b.disabled=false)}});</script></body></html>`;
 return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`}});
}
export async function handleStagingAdmin(request,env,ctx,{probe=diagnoseSquareSandboxLocation}={}){
 const u=new URL(request.url),origin=env?.EXCURSION_STAGING_ORIGIN;
 if(u.pathname===SHARED_OWNER_PATH)return handleStagingSharedPayment(request,env,ctx);
 if(u.pathname===SHARED_OWNER_PAGE)return handleStagingManualPaymentPage(request,env,ctx);
 if(u.pathname===MANUAL_EXCURSION_PATH)return handleStagingManualExcursion(request,env,ctx);
 if(u.pathname.startsWith('/secure-admin/excursions/')){
  if(env?.EXCURSION_ENVIRONMENT!=='staging'||env.EXCURSION_ADMIN_ENABLED!=='true'||env.EXCURSION_OPERATIONAL_TIMING_ENABLED!=='true'||!origin||u.origin!==origin)return json({error:'not found'},404);
  return createOperationalAdminHost({origin,authenticateOwner:createStagingOwnerAuthenticator({ctx,env})})(request,env);
 }
 if(u.pathname.startsWith('/secure-admin/excursion-trip-'))return handleFixtureTrip(request,env,ctx,createStagingOwnerAuthenticator({ctx,env}),isEmptyPost);
 if(u.pathname==='/secure-admin/excursion-request-driver')return handleFixtureDriverPage(request,env,createStagingOwnerAuthenticator({ctx,env}));
 if(u.pathname==='/secure-admin/excursion-request-approve')return handleFixtureApproval(request,env,ctx,createStagingOwnerAuthenticator({ctx,env}),isEmptyPost);
 if(u.pathname==='/secure-admin/excursion-request-review')return handleFixtureReview(request,env,ctx,createStagingOwnerAuthenticator({ctx,env}));
 if(u.pathname===riderFixturePath||u.pathname.startsWith(riderFixturePath+'/'))return handleRiderFixture(request,env,ctx,isEmptyPost);
 if(u.pathname===demoPath||u.pathname.startsWith(demoPath+'/'))return handleOwnerBookingDemo(request,env,ctx,isEmptyPost);
 if(u.pathname===auditPath||u.pathname===financePath){
  if(!auditEnabled(env)||!origin||!origin.startsWith('https://')||u.origin!==origin)return json({error:'not found'},404);
  const owner=await createStagingOwnerAuthenticator({ctx,env})(request);
  if(owner?.role!=='owner')return json({error:'forbidden'},403);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  try{const stub=env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY));const a=await stub.readReconciliationAudit(owner);if(u.pathname===auditPath)return json(a,200);return financialStatusPage(a,await stub.readFeeCheckpoint(owner))}catch{return json({error:'unavailable'},503)}
 }
 const smokeAction=smokeActions.find(a=>u.pathname===smokePath+'-'+a);
 if(u.pathname===smokePath||smokeAction){
  if(!smokeEnabled(env)||!origin||!origin.startsWith('https://')||u.origin!==origin||(smokeAction&&u.search))return json({error:'not found'},404);
  const owner=await createStagingOwnerAuthenticator({ctx,env})(request);
  if(owner?.role!=='owner')return json({error:'forbidden'},403);
  if(!smokeAction)return request.method==='GET'?hostedSmokePage():json({error:'method not allowed'},405);
  if(request.method!=='POST')return json({error:'method not allowed'},405);
  if(request.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  if(!await isEmptyPost(request))return json({error:'unexpected body'},400);
  try{
   const stub=env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(SMOKE_NAME));
   return json(await stub.runHostedSmoke(smokeAction),200);
  }catch{return json({status:'unavailable'},503)}
 }
 // Access redirects and clients may append query parameters. Read-only health and test-page GETs ignore them; the provider probe rejects them.
 if(env?.EXCURSION_ENVIRONMENT!=='staging'||env?.EXCURSION_ADMIN_ENABLED!=='true'||!origin||u.origin!==origin||!origin.startsWith('https://')|| (u.search && !(['/secure-admin/staging-health','/secure-admin/square-sandbox-test'].includes(u.pathname) && request.method==='GET')) ||!['/secure-admin/staging-health','/secure-admin/square-sandbox-test','/secure-admin/square-sandbox-check'].includes(u.pathname))return json({error:'not found'},404);
 const owner=await createStagingOwnerAuthenticator({ctx,env})(request);
 if(owner?.role!=='owner')return json({error:'forbidden'},403);
 if(u.pathname==='/secure-admin/square-sandbox-test'){
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  return sandboxTestPage(env.EXCURSION_SQUARE_SANDBOX_CHECK==='true');
 }
 if(u.pathname.endsWith('/staging-health')){
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  return json({ok:true,environment:'staging',ownerAuthenticated:true,squareProbeEnabled:env.EXCURSION_SQUARE_SANDBOX_CHECK==='true'},200);
 }
 if(request.method!=='POST')return json({error:'method not allowed'},405);
 if(request.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
 if(env.EXCURSION_SQUARE_SANDBOX_CHECK!=='true')return json({error:'not found'},404);
 if(!await isEmptyPost(request))return json({error:'unexpected body'},400);
 try{
  const outcome=await probe(env);
  if(outcome===true||outcome?.ok===true)return json({ok:true,environment:'sandbox'},200);
  const reason=sandboxFailureCodes.includes(outcome?.reason)?outcome.reason:'UNKNOWN';
  return json({ok:false,environment:'sandbox',reason},503);
 }catch{return json({ok:false,environment:'sandbox',reason:'UNKNOWN'},503)}
}
