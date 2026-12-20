// Maintenance-only legacy ingress fence. Mount before the first route branch
// in both deployed legacy Workers, so custom domains, workers.dev and service
// bindings all traverse the same check. The original service stays unchanged
// when the flag is unset or explicitly false.
export function legacyMigrationFence(request,env,corsHeaders){
 if(env?.BRC_LEGACY_MIGRATION_FENCE!=='true')return null;
 const method=request.method.toUpperCase(),url=new URL(request.url);
 // Only transport preflight and the existing static health response are safe.
 // Booking GETs may rebuild a KV dispatch snapshot; block all data endpoints.
 if(method==='OPTIONS'||(method==='GET'&&url.pathname==='/'&&!url.search))return null;
 const headers=new Headers(typeof corsHeaders==='function'?corsHeaders():undefined);
 headers.set('Content-Type','application/json');
 headers.set('Cache-Control','no-store, private');
 headers.set('Retry-After','120');
 return new Response(JSON.stringify({ok:false,error:'Temporarily unavailable during scheduled maintenance'}),{status:503,headers});
}
