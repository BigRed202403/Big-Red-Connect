// Install ahead of every existing Bookings route during controlled cutover.
// This is deliberately whole-worker rather than a list of known public paths.
// Do not change the deployed mode until driver/rider replacements are ready.
export function createLegacyBookingsFence(legacyFetch){
 if(typeof legacyFetch!=='function')throw Error('Legacy bookings handler unavailable');
 return async(req,env,ctx)=>{
  if(env?.LEGACY_BOOKINGS_MODE==='legacy')return legacyFetch(req,env,ctx);
  return Response.json({error:'Legacy booking service unavailable'},{status:503,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 };
}
