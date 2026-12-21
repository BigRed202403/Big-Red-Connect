import {DurableObject} from 'cloudflare:workers';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {RiderProofStore} from './rider-proof-store.mjs';
import {RiderSessionStore} from './rider-session-store.mjs';
import {createStagingRiderAuth} from './staging-rider-auth.mjs';
import {runHostedSmoke} from './staging-hosted-smoke.mjs';
import {runHostedReservation} from './staging-hosted-reservation.mjs';
import {runOwnerBookingDemo} from './staging-owner-booking-demo.mjs';
import {runReconciliationAudit,dispatchScheduledAudit,readReconciliationAudit} from './staging-reconciliation-audit.mjs';
import {createStagingFeeRunner,dispatchScheduledFees,readFeeCheckpoint} from './staging-fee-sync.mjs';
import {runFixtureRequest,readFixtureRequest,approveFixtureRequest,runFixtureReservation,runFixtureTrip} from './staging-rider-request.mjs';
import {handleStagingAdmin} from './staging-admin-host.mjs';
import {manageFixturePayment,stagingSharedEnabled} from './staging-shared-payment.mjs';
import {stagingManualObject,stagingManualActor,isManualFixtureItinerary,MANUAL_EXCURSION_FIXTURE_RIDER} from './staging-manual-excursion.mjs';

// Separate Worker-local SQLite namespaces. No production bindings or public
// pass-through to coordinator, proof or session storage.
export class StagingBookingCoordinator extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.impl=new BookingCoordinator(ctx,stagingManualObject(ctx,env)?{EXCURSION_ENVIRONMENT:'staging',EXCURSION_MANUAL_OWNER_ENABLED:'true',EXCURSION_SHARED_LEDGER_ENABLED:stagingSharedEnabled(env)?'true':'false'}:{});this.smokeCtx=ctx;this.smokeEnv=env;this.feeRunner=createStagingFeeRunner({env,ctx,coordinator:this.impl})}
 manageFixturePayment(b,actor){return manageFixturePayment({env:this.smokeEnv,ctx:this.smokeCtx,impl:this.impl,b,actor})}
 findManualExcursion(actor,id,hash){if(!stagingManualObject(this.smokeCtx,this.smokeEnv)||!stagingManualActor(actor,this.smokeEnv))throw Error('Manual excursion unavailable');return this.impl.findManualExcursion(actor,id,hash)}
 createManualExcursion(actor,riderId,hash,command,consent){if(!stagingManualObject(this.smokeCtx,this.smokeEnv)||!stagingManualActor(actor,this.smokeEnv)||riderId!==MANUAL_EXCURSION_FIXTURE_RIDER||!isManualFixtureItinerary(command?.input?.itinerary))throw Error('Manual excursion unavailable');return this.impl.createManualExcursion(actor,riderId,hash,command,consent)}
 runFixtureTrip(action,actor){return runFixtureTrip({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,actor,action})}
 runFixtureReservation(action,owner,rider){return runFixtureReservation({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,action,owner,rider})}
 approveFixtureRequest(actor){return approveFixtureRequest({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,actor})}
 readFixtureRequest(actor){return readFixtureRequest({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,actor})}
 submitFixtureRequest(draft,actor){return runFixtureRequest({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,draft,actor})}
 runScheduledFees(now){return this.feeRunner(now)}
 readFeeCheckpoint(actor){return readFeeCheckpoint({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,actor})}
 readReconciliationAudit(actor){return readReconciliationAudit({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,actor})}
 runReconciliationAudit(now){return runReconciliationAudit({env:this.smokeEnv,ctx:this.smokeCtx,coordinator:this.impl,now})}
 runOwnerBookingDemo(action,actor){return runOwnerBookingDemo({ctx:this.smokeCtx,env:this.smokeEnv,coordinator:this.impl,action,actor})}
 runHostedReservation(action,bookingId,actor){return runHostedReservation({ctx:this.smokeCtx,env:this.smokeEnv,coordinator:this.impl,action,bookingId,actor})}
 runHostedSmoke(action){return runHostedSmoke({ctx:this.smokeCtx,env:this.smokeEnv,ledger:this.impl.hostedCheckout,action})}
 fetch(request){return this.impl.fetch(request)}
 executeForRider(command,actor,now){return this.impl.executeForRider(command,actor,now)}
 executeGeneralRiderRequest(command,actor){if(this.smokeEnv.EXCURSION_GENERAL_REQUEST_ENABLED!=='true')return {ok:false,error:'unavailable'};return this.impl.executeGeneralRiderRequest(command,actor)}
 readOperationalBoard(actor){if(this.smokeEnv.EXCURSION_OPERATIONAL_TIMING_ENABLED!=='true')return null;return this.impl.readOperationalBoard(actor)}
 readOwnedExcursions(actor){if(this.smokeEnv.EXCURSION_OPERATIONAL_TIMING_ENABLED!=='true')return null;return this.impl.readOwnedExcursions(actor)}
 // Private RPC only; no public timing route or simulated clock access.
 executeOperationalTiming(command,actor){if(this.smokeEnv.EXCURSION_OPERATIONAL_TIMING_ENABLED!=='true')return {ok:false,error:'unavailable'};return this.impl.executeOperationalTiming(command,actor)}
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

import {routeQuoStagingIngress} from './inbound-phone-staging.mjs';
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export default {
 async scheduled(controller,env){await dispatchScheduledAudit(env,controller.scheduledTime);await dispatchScheduledFees(env,controller.scheduledTime)},
 async fetch(request,env,ctx){
  if(env?.EXCURSION_ENVIRONMENT!=='staging')return hidden();
  if(new URL(request.url).pathname==='/webhooks/quo/inbound-verification')return routeQuoStagingIngress(request,env);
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
