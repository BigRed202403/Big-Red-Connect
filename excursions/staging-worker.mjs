import {DurableObject} from 'cloudflare:workers';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {RiderProofStore} from './rider-proof-store.mjs';
import {RiderSessionStore} from './rider-session-store.mjs';
import {createStagingRiderAuth} from './staging-rider-auth.mjs';
import {handleStagingAdmin} from './staging-admin-host.mjs';

// Separate Worker-local SQLite namespaces. No production bindings or public
// pass-through to coordinator, proof or session storage.
export class StagingBookingCoordinator extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.impl=new BookingCoordinator(ctx,{})}
 fetch(request){return this.impl.fetch(request)}
 executeForRider(command,actor,now){return this.impl.executeForRider(command,actor,now)}
}
export class StagingRiderProofStore extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.impl=new RiderProofStore(ctx)}
 fetch(request){return this.impl.fetch(request)}
 create(...args){return this.impl.create(...args)}
 consume(...args){return this.impl.consume(...args)}
 pruneExpired(...args){return this.impl.pruneExpired(...args)}
}
export class StagingRiderSessionStore extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.impl=new RiderSessionStore(ctx)}
 fetch(request){return this.impl.fetch(request)}
 create(...args){return this.impl.create(...args)}
 get(...args){return this.impl.get(...args)}
 delete(...args){return this.impl.delete(...args)}
 pruneExpired(...args){return this.impl.pruneExpired(...args)}
}

const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export default {
 async fetch(request,env,ctx){
  // Temporary staging-only route diagnosis. Never log URLs, headers, identity or tokens.
  const routeUrl=new URL(request.url);
  console.log(JSON.stringify({event:'excursion-staging-route-check',environmentOk:env?.EXCURSION_ENVIRONMENT==='staging',adminEnabled:env?.EXCURSION_ADMIN_ENABLED==='true',expectedOriginConfigured:typeof env?.EXCURSION_STAGING_ORIGIN==='string'&&env.EXCURSION_STAGING_ORIGIN.startsWith('https://'),originMatches:routeUrl.origin===env?.EXCURSION_STAGING_ORIGIN,healthPath:routeUrl.pathname==='/secure-admin/staging-health',adminPath:routeUrl.pathname.startsWith('/secure-admin/'),rootPath:routeUrl.pathname==='/',hasQuery:!!routeUrl.search,methodGet:request.method==='GET',accessContextPresent:!!ctx?.access,audienceMatches:!!ctx?.access&&ctx.access.aud===env?.EXCURSION_ACCESS_AUD}));
  if(env?.EXCURSION_ENVIRONMENT!=='staging')return hidden();
  if(new URL(request.url).pathname.startsWith('/secure-admin/'))return handleStagingAdmin(request,env,ctx);
  if(env.EXCURSION_RIDER_ENABLED!=='true')return hidden();
  const origin=env.EXCURSION_STAGING_ORIGIN;
  try{
   if(!origin||new URL(origin).origin!==origin||!origin.startsWith('https://')||new URL(request.url).origin!==origin)return hidden();
   // Enrollment is intentionally unavailable here until a real, separately
   // verified owner Access adapter is integrated. No caller headers confer authority.
   const auth=createStagingRiderAuth({env,origin,authenticateOwner:async()=>null});
   return await auth.fetch(request);
  }catch{return Response.json({error:'service unavailable'},{status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
 }
};
