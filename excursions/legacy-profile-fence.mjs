// Install before legacy routing, including direct workers.dev requests.
// Fenced mode denies all legacy operations, not just known write methods.
export function createLegacyProfileFence(legacyFetch){
 if(typeof legacyFetch!=='function')throw Error('Legacy handler unavailable');
 return async function fetch(request,env,ctx){
  if(env?.LEGACY_PROFILE_MODE==='legacy')return legacyFetch(request,env,ctx);
  return Response.json({error:'Legacy profile service unavailable'},{status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 };
}
