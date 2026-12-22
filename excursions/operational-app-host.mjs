import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {createOperationalTimingGateway,dispatchOperationalTiming} from './operational-timing-gateway.mjs';
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const valid=id=>typeof id==='string'&&id.trim()===id&&id.length>0&&id.length<=200;
const enabled=env=>env?.EXCURSION_OPERATIONAL_TIMING_ENABLED==='true'&&(env.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_SHARED_DISPATCH_READY==='true');
const canonical=env=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY);
export function createOperationalAdminHost({origin,authenticateOwner,ownerReviewAvailable=false,pickupTravelAvailable=false,cancellationAvailable=false,refundMaintenanceAvailable=false,readBoard=(env,actor)=>canonical(env).readOperationalBoard(actor),dispatch=dispatchOperationalTiming}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof authenticateOwner!=='function')throw Error('Trusted owner service required');
 const authenticate=async(request,env)=>{const a=await authenticateOwner(request,env);return a?.role==='owner'&&valid(a.id)?a:null};
 const timing=createOperationalTimingGateway({origin,path:'/secure-admin/excursions/timing',authenticate,authorize:async({actor})=>actor.role==='owner',dispatch});
 return async(request,env)=>{
  const u=new URL(request.url);
  if(!enabled(env)||u.origin!==origin||u.search)return json({error:'not found'},404);
  if(u.pathname==='/secure-admin/excursions/timing')return timing(request,env);
  if(u.pathname!=='/secure-admin/excursions/board')return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  try{
   const actor=await authenticate(request,env);if(!actor)return json({error:'unauthorized'},401);
   const board=await readBoard(env,actor);if(!board||!Array.isArray(board.bookings)||!Number.isSafeInteger(board.serverNowMs))throw Error();
   return json({...board,...(ownerReviewAvailable?{ownerReviewEnabled:true}:{}),...(pickupTravelAvailable?{pickupTravelEnabled:true}:{}),...(cancellationAvailable?{cancellationEnabled:true}:{}),...(refundMaintenanceAvailable?{refundMaintenanceEnabled:true}:{})},200);
  }catch{return json({error:'unavailable'},503)}
 };
}
export function createOwnedExcursionHost({origin,sessions,requestAvailable=false,paymentAvailable=false,cancellationAvailable=false,venues,readOwned=(env,actor)=>canonical(env).readOwnedExcursions(actor)}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof sessions?.authenticate!=='function')throw Error('Guarded rider session required');
 return async(request,env)=>{
  const u=new URL(request.url);
  if(!enabled(env)||env.EXCURSION_RIDER_ENABLED!=='true'||u.origin!==origin||u.pathname!=='/secure-rider/excursions'||u.search)return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  let actor;try{actor=await sessions.authenticate(request)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!valid(actor.id))return json({error:'unauthorized'},401);
  try{const board=await readOwned(env,{role:'rider',id:actor.id});if(!board||!Array.isArray(board.bookings)||!Number.isSafeInteger(board.serverNowMs))throw Error();return json({...board,requestsEnabled:requestAvailable===true&&env.EXCURSION_GENERAL_REQUEST_ENABLED==='true',...(paymentAvailable?{paymentsEnabled:true}:{}),...(cancellationAvailable?{cancellationEnabled:true}:{}),...(requestAvailable&&Array.isArray(venues)?{venues:venues.map(v=>({id:v.id,label:v.label,...(v.availabilityWindow?{availabilityWindow:{fromMs:v.availabilityWindow.fromMs,toMs:v.availabilityWindow.toMs}}:{}),highDemandWindows:Array.isArray(v.highDemandWindows)?v.highDemandWindows.map(w=>({fromMs:w.fromMs,toMs:w.toMs})):[]}))}:{})},200)}catch{return json({error:'unavailable'},503)}
 };
}
