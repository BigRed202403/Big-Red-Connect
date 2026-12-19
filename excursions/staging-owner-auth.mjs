// Use Cloudflare's runtime-authenticated Access context, not request headers.
// This helper must only receive the actual direct-invocation ExecutionContext.
// A distinct staging application audience is mandatory; no fallback to live Admin.
const emailOk=x=>typeof x==='string'&&x.length>0&&x.length<=254&&x.trim()===x&&/^[^\s@]+@[^\s@]+$/.test(x);
export function createStagingOwnerAuthenticator({ctx,env}={}){
 const configuredEmail=env?.EXCURSION_OWNER_EMAIL,aud=env?.EXCURSION_ACCESS_AUD;
 return async()=>{
  if(env?.EXCURSION_ENVIRONMENT!=='staging'||env?.EXCURSION_ADMIN_ENABLED!=='true'||!emailOk(configuredEmail)||typeof aud!=='string'||!aud.trim()||aud.length>200)return null;
  try{
   if(ctx?.access?.aud!==aud||typeof ctx.access.getIdentity!=='function')return null;
   const identity=await ctx.access.getIdentity();
   if(!emailOk(identity?.email)||identity.email.toLowerCase()!==configuredEmail.toLowerCase())return null;
   // Service identities must not receive the owner's interactive authority.
   if(identity.service_token_id||identity.service_token_name||identity.email.startsWith('non_identity@'))return null;
   return {id:configuredEmail.toLowerCase(),role:'owner'};
  }catch{return null}
 };
}
