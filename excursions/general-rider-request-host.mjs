import {POLICY} from './domain.mjs';
import {riderPreview,riderRequestPayload} from './rider-request.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
const json=(v,status)=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,fields)=>plain(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const str=(x,max)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max;
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const validDraft=d=>keys(d,['pickupMs','durationMinutes','passengers','itinerary'])&&int(d.pickupMs,1,Number.MAX_SAFE_INTEGER)&&int(d.durationMinutes,60,1440)&&d.durationMinutes%15===0&&int(d.passengers,1,4)&&(keys(d.itinerary,['type','pickup','dropoff','description'])||(keys(d.itinerary,['type','pickup','dropoff','description','venueId'])&&str(d.itinerary.venueId,80)&&/^[A-Za-z0-9_-]{1,80}$/.test(d.itinerary.venueId)))&&['destination','neighborhood','multiple','private'].includes(d.itinerary.type)&&['pickup','dropoff','description'].every(k=>str(d.itinerary[k],300));
async function body(request){
 if(request.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!request.body)throw Error();
 const reader=request.body.getReader(),decode=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw Error()}raw+=decode.decode(value,{stream:true})}raw+=decode.decode()}finally{reader.releaseLock()}
 return JSON.parse(raw);
}
async function bookingId(actorId,requestId){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['excursion-request-v1',actorId,requestId])));
 return 'excursion-'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
export function createGeneralRiderRequestHost({origin,sessions,resolvePricing,dispatch,clock=Date.now}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof sessions?.authenticate!=='function'||[resolvePricing,dispatch,clock].some(f=>typeof f!=='function'))throw Error('Verified identity and trusted pricing services required');
 return async(request,env)=>{
  const u=new URL(request.url),quotePath='/secure-rider/excursions/quote',submitPath='/secure-rider/excursions/request';
  if((env?.EXCURSION_ENVIRONMENT==='production'&&env.EXCURSION_SHARED_DISPATCH_READY!=='true')||env?.EXCURSION_RIDER_ENABLED!=='true'||env.EXCURSION_GENERAL_REQUEST_ENABLED!=='true'||u.origin!==origin||u.search||![quotePath,submitPath].includes(u.pathname))return json({error:'not found'},404);
  if(request.method!=='POST')return json({error:'method not allowed'},405);
  if(request.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;try{actor=await sessions.authenticate(request)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!str(actor.id,200))return json({error:'unauthorized'},401);
  let b;const submit=u.pathname===submitPath;
  try{
   b=await body(request);
   if(!keys(b,submit?['draft','requestId','policyVersion','acknowledged','estimatedTotalCents','pickupFeeCents','minimumMinutes']:['draft'])||!validDraft(b.draft))throw Error();
   if(submit&&(!str(b.requestId,80)||!/^[A-Za-z0-9_-]+$/.test(b.requestId)||b.acknowledged!==true||b.policyVersion!==POLICY.version||!int(b.estimatedTotalCents,0,Number.MAX_SAFE_INTEGER)||!int(b.pickupFeeCents,0,Number.MAX_SAFE_INTEGER)||![60,120].includes(b.minimumMinutes)))throw Error();
  }catch{return json({error:'invalid request'},400)}
  try{
   const now=clock();const pricing=await resolvePricing({draft:b.draft,actor,env,now});
   if(typeof pricing?.highDemand!=='boolean'||!int(pricing.pickupFeeCents,0,Number.MAX_SAFE_INTEGER))throw Error('Verified pricing required');
   const quote=riderPreview(b.draft,{...pricing,nowMs:now});
   const estimate={minimumMinutes:quote.minimumMinutes,hourlyCents:quote.hourlyCents,reservationCents:quote.reservationCents,estimatedTotalCents:quote.estimatedTotalCents,estimatedAfterReservationCents:quote.estimatedAfterReservationCents,pickupFeeCents:quote.pickupFeeCents,policyVersion:POLICY.version};
   if(!submit)return json(estimate,200);
   if(b.estimatedTotalCents!==estimate.estimatedTotalCents||b.pickupFeeCents!==estimate.pickupFeeCents||b.minimumMinutes!==estimate.minimumMinutes)return json({error:'quote changed',estimate},409);
   const id=await bookingId(actor.id,b.requestId);
   const p=riderRequestPayload(b.draft,true);
   const command={id,action:'request',commandId:id+'-request',expectedRevision:0,input:{acknowledged:true,pickupMs:p.pickupMs,durationMinutes:p.durationMinutes,passengers:p.passengers,itinerary:{...p.itinerary,...(b.draft.itinerary.venueId?{venueId:b.draft.itinerary.venueId,...(pricing.venueLabel?{venueLabel:pricing.venueLabel}:{})}:{})},highDemand:pricing.highDemand,pickupFeeCents:pricing.pickupFeeCents},...(Number.isSafeInteger(pricing.pickupTravelMinutes)&&pricing.pickupTravelMinutes>=0&&pricing.pickupTravelMinutes<=180?{pickupTravelMinutes:pricing.pickupTravelMinutes}:{})};
   const result=await dispatch(env,command,{id:actor.id,role:'rider'});
   if(result?.ok!==true)return json({error:'request unavailable'},409);
   return json({bookingId:id,revision:result.revision,status:'requested',estimate},200);
  }catch{return json({error:'request unavailable'},503)}
 };
}
export async function dispatchGeneralRiderRequest(env,command,actor){
 // The real coordinator wrapper must read its own clock. No timestamp is sent.
 return env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).executeGeneralRiderRequest(command,actor);
}

export function createExcursionDurationHost({origin,sessions,resolveDuration}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof sessions?.authenticate!=='function'||typeof resolveDuration!=='function')throw Error('Guarded routing required');
 return async(request,env)=>{
  const u=new URL(request.url);
  if((env?.EXCURSION_ENVIRONMENT==='production'&&env.EXCURSION_SHARED_DISPATCH_READY!=='true')||env?.EXCURSION_RIDER_ENABLED!=='true'||env.EXCURSION_GENERAL_REQUEST_ENABLED!=='true'||u.origin!==origin||u.search||u.pathname!=='/secure-rider/excursions/duration')return json({error:'not found'},404);
  if(request.method!=='POST')return json({error:'method not allowed'},405);
  if(request.headers.get('Origin')!==origin||request.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'forbidden'},403);
  let actor;try{actor=await sessions.authenticate(request)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!str(actor.id,200))return json({error:'unauthorized'},401);
  let b;try{b=await body(request);if(!keys(b,['pickup','dropoff','stops'])||!str(b.pickup,300)||!str(b.dropoff,300)||!Array.isArray(b.stops)||b.stops.length>3||b.stops.some(s=>!str(s,300)))throw Error()}catch{return json({error:'invalid request'},400)}
  try{const result=await resolveDuration({...b,actor:{id:actor.id,role:'rider'}});if(!int(result?.drivingMinutes,0,1440))throw Error();return json({drivingMinutes:result.drivingMinutes},200)}catch{return json({error:'route unavailable'},503)}
 };
}
