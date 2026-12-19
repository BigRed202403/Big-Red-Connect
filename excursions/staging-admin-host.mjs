import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
import {diagnoseSquareSandboxLocation,sandboxFailureCodes} from './staging-square-probe.mjs';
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
export async function handleStagingAdmin(request,env,ctx,{probe=diagnoseSquareSandboxLocation}={}){
 const u=new URL(request.url),origin=env?.EXCURSION_STAGING_ORIGIN;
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
