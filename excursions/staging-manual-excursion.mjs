// Private synthetic-only staging path; never references production data, Maps or Square.
import {createManualExcursionService,createManualExcursionHost} from './manual-excursion-booking.mjs';
import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
export const MANUAL_EXCURSION_FIXTURE_KEY='owner-manual-excursion-fixture-v1';
export const MANUAL_EXCURSION_FIXTURE_RIDER='rider-staging-manual-excursion-v1';
export const MANUAL_EXCURSION_FIXTURE_PHONE='+14055550100';
export const MANUAL_EXCURSION_PATH='/secure-admin/excursions/manual';
export const stagingManualEnabled=e=>e?.EXCURSION_ENVIRONMENT==='staging'&&e.EXCURSION_ADMIN_ENABLED==='true'&&e.EXCURSION_RIDER_ENABLED==='false'&&e.EXCURSION_MANUAL_OWNER_ENABLED==='true'&&typeof e.EXCURSION_OWNER_EMAIL==='string'&&!!e.EXCURSION_OWNER_EMAIL.trim();
export function stagingManualObject(ctx,env){
 return stagingManualEnabled(env)&&ctx?.id?.toString()===env.RESERVATION_LOCK?.idFromName(MANUAL_EXCURSION_FIXTURE_KEY)?.toString();
}
export function stagingManualActor(actor,env){
 return stagingManualEnabled(env)&&actor?.role==='owner'&&actor.id===env.EXCURSION_OWNER_EMAIL.toLowerCase();
}
export function isManualFixtureItinerary(itinerary){
 return itinerary?.eventName==='Synthetic excursion'&&itinerary.eventAddress==='Synthetic event address'&&itinerary.pickup==='Synthetic pickup'&&itinerary.dropoff==='Synthetic dropoff'&&Array.isArray(itinerary.stops)&&itinerary.stops.length<=1&&itinerary.stops.every(x=>x==='Synthetic stop')&&['custom','fixture-high-demand'].includes(itinerary.venueId);
}
export async function handleStagingManualExcursion(request,env,ctx){
 const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store, private'}});
 if(!stagingManualEnabled(env)||!env.EXCURSION_STAGING_ORIGIN||new URL(request.url).origin!==env.EXCURSION_STAGING_ORIGIN||new URL(request.url).pathname!==MANUAL_EXCURSION_PATH)return hidden();
 try{
  const authenticate=createStagingOwnerAuthenticator({ctx,env});
  // The separate named object prevents fixture bookings from appearing in normal staging dispatch.
  const coordinator=env.RESERVATION_LOCK.getByName(MANUAL_EXCURSION_FIXTURE_KEY);
  const service=createManualExcursionService({coordinator,resolvePricing:async({draft,actor})=>{
   if(!stagingManualActor(actor,env)||!isManualFixtureItinerary(draft.itinerary))throw Error('Synthetic itinerary required');
   const highDemand=draft.itinerary.venueId==='fixture-high-demand';
   return {highDemand,pickupFeeCents:highDemand?1000:0,venueLabel:highDemand?'Synthetic high-demand excursion':'Synthetic excursion'};
  },resolveReviewedRider:async(actor,phone)=>stagingManualActor(actor,env)&&phone===MANUAL_EXCURSION_FIXTURE_PHONE?{riderId:MANUAL_EXCURSION_FIXTURE_RIDER,phone}:null});
  return createManualExcursionHost({origin:env.EXCURSION_STAGING_ORIGIN,authenticate,service,isReady:stagingManualEnabled})(request,env);
 }catch{return Response.json({error:'unavailable'},{status:503,headers:{'Cache-Control':'no-store, private'}})}
}
