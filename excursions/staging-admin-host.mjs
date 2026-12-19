import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
import {verifySquareSandboxLocation} from './staging-square-probe.mjs';
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export async function handleStagingAdmin(request,env,ctx,{probe=verifySquareSandboxLocation}={}){
 const u=new URL(request.url),origin=env?.EXCURSION_STAGING_ORIGIN;
 // Access redirects and clients may append query parameters. The read-only health GET ignores all of them; no other route accepts them.
 if(env?.EXCURSION_ENVIRONMENT!=='staging'||env?.EXCURSION_ADMIN_ENABLED!=='true'||!origin||u.origin!==origin||!origin.startsWith('https://')|| (u.search && !(u.pathname==='/secure-admin/staging-health' && request.method==='GET')) ||!['/secure-admin/staging-health','/secure-admin/square-sandbox-check'].includes(u.pathname))return json({error:'not found'},404);
 const owner=await createStagingOwnerAuthenticator({ctx,env})(request);
 if(owner?.role!=='owner')return json({error:'forbidden'},403);
 if(u.pathname.endsWith('/staging-health')){
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  return json({ok:true,environment:'staging',ownerAuthenticated:true,squareProbeEnabled:env.EXCURSION_SQUARE_SANDBOX_CHECK==='true'},200);
 }
 if(request.method!=='POST')return json({error:'method not allowed'},405);
 if(request.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
 if(request.body!==null)return json({error:'unexpected body'},400);
 if(env.EXCURSION_SQUARE_SANDBOX_CHECK!=='true')return json({error:'not found'},404);
 try{
  const ok=await probe(env);
  return json({ok:ok===true,environment:'sandbox'},ok===true?200:503);
 }catch{return json({ok:false,environment:'sandbox'},503)}
}
