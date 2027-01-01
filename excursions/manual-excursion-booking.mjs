// Owner-assisted excursion requests use the existing canonical pricing and lifecycle.
// This host is not mounted until the private coordinator and owner identity gates are enabled.
import {POLICY} from './domain.mjs';
import {riderPreview} from './rider-request.mjs';
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const str=(v,max,min=1)=>typeof v==='string'&&v.trim()===v&&v.length>=min&&v.length<=max;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const whole=n=>Number.isSafeInteger(n)&&n>=0;
const riderId=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const draftKeys=['phone','pickupMs','durationMinutes','passengers','eventName','eventAddress','pickup','stops','dropoff','venueId'];
const estimateKeys=['estimatedTotalCents','pickupFeeCents','minimumMinutes','policyVersion'];
const validEstimate=e=>exact(e,estimateKeys)&&whole(e.estimatedTotalCents)&&whole(e.pickupFeeCents)&&[60,120].includes(e.minimumMinutes)&&e.policyVersion===POLICY.version;
const validConsent=c=>exact(c,['accepted','method'])&&c.accepted===true&&['verbal','written','in_person'].includes(c.method);
function normalizeDraft(d,quoteOnly){
 if(!exact(d,draftKeys)||!(quoteOnly&&d.phone===''||!!normalizeRiderPhone(d.phone))||!whole(d.pickupMs)||d.pickupMs===0||!whole(d.durationMinutes)||d.durationMinutes<60||d.durationMinutes>1440||d.durationMinutes%15!==0||!whole(d.passengers)||d.passengers<1||d.passengers>4||!str(d.eventName,120)||!str(d.eventAddress,200,0)||!str(d.pickup,300)||!str(d.dropoff,300)||!Array.isArray(d.stops)||d.stops.length>3||!d.stops.every(s=>str(s,300))||!id(d.venueId))throw Error('Invalid manual excursion draft');
 const description=[d.eventName,d.eventAddress,...d.stops].filter(Boolean).join(' · ');
 if(description.length>300)throw Error('Itinerary description exceeds limit');
 return {phone:d.phone===''?'':normalizeRiderPhone(d.phone),draft:{pickupMs:d.pickupMs,durationMinutes:d.durationMinutes,passengers:d.passengers,itinerary:{type:d.stops.length?'multiple':'destination',pickup:d.pickup,dropoff:d.dropoff,description,venueId:d.venueId,eventName:d.eventName,eventAddress:d.eventAddress,stops:[...d.stops]}}};
}
const estimate=(q)=>Object.fromEntries(estimateKeys.map(k=>[k,k==='policyVersion'?POLICY.version:q[k]]));
function validate(input){
 if(input?.action==='recover'&&exact(input,['action','requestId'])&&id(input.requestId))return null;
 if(input?.action==='quote'&&exact(input,['action','draft']))return normalizeDraft(input.draft,true);
 if(input?.action==='create'&&exact(input,['action','draft','requestId','estimate','consent'])&&id(input.requestId)&&validEstimate(input.estimate)&&validConsent(input.consent))return normalizeDraft(input.draft,false);
 throw Error('Invalid manual excursion command');
}
export function createManualExcursionService({coordinator,resolvePricing,resolveReviewedRider,clock=Date.now}={}){
 if(!['findManualExcursion','createManualExcursion'].every(k=>typeof coordinator?.[k]==='function')||[resolvePricing,resolveReviewedRider,clock].some(f=>typeof f!=='function'))throw Error('Trusted owner excursion services required');
 return async(actor,input)=>{
  if(actor?.role!=='owner'||!str(actor.id,200))throw Error('Owner required');
  const normalized=validate(input);
  if(input.action==='recover'){
   if(typeof coordinator.recoverManualExcursion!=='function')throw Error('Recovery unavailable');
   return coordinator.recoverManualExcursion(actor,'excursion-manual-'+await hash([actor.id,input.requestId]));
  }
  const {draft,phone}=normalized,now=clock();
  if(!whole(now))throw Error('Trusted clock required');
  let bookingId,requestHash;
  if(input.action==='create'){
   bookingId='excursion-manual-'+await hash([actor.id,input.requestId]);
   requestHash=await hash([normalized,estimate(input.estimate),input.consent.method]);
   const previous=await coordinator.findManualExcursion(actor,bookingId,requestHash);
   if(previous)return previous;
  }
  if(draft.pickupMs<=now)throw Error('Future pickup required');
  const pricing=await resolvePricing({draft,actor,now});
  if(typeof pricing?.highDemand!=='boolean'||!whole(pricing.pickupFeeCents))throw Error('Verified pricing required');
  const q=riderPreview(draft,{...pricing,nowMs:now}),current=estimate(q);
  const view={...current,hourlyCents:q.hourlyCents,reservationCents:q.reservationCents,estimatedAfterReservationCents:q.estimatedAfterReservationCents,...(Number.isSafeInteger(pricing.pickupTravelMinutes)&&pricing.pickupTravelMinutes>=0&&pricing.pickupTravelMinutes<=180?{pickupTravelMinutes:pricing.pickupTravelMinutes}:{})};
  if(input.action==='quote')return {status:'quote',estimate:view};
  if(estimateKeys.some(k=>input.estimate[k]!==current[k]))return {status:'quote_changed',estimate:view};
  const identity=await resolveReviewedRider(actor,phone);
  if(!riderId(identity?.riderId)||identity.phone!==phone)return {status:'identity_review_required'};
  const command={id:bookingId,action:'request',commandId:bookingId+'-request',expectedRevision:0,input:{acknowledged:true,pickupMs:draft.pickupMs,durationMinutes:draft.durationMinutes,passengers:draft.passengers,itinerary:{...draft.itinerary,...(pricing.venueLabel?{venueLabel:pricing.venueLabel}:{})},highDemand:pricing.highDemand,pickupFeeCents:pricing.pickupFeeCents},...(Number.isSafeInteger(pricing.pickupTravelMinutes)&&pricing.pickupTravelMinutes>=0&&pricing.pickupTravelMinutes<=180?{pickupTravelMinutes:pricing.pickupTravelMinutes}:{})};
  const result=await coordinator.createManualExcursion(actor,identity.riderId,requestHash,command,{method:input.consent.method,estimate:current});
  if(!['requested','conflict'].includes(result?.status))throw Error('Manual excursion not confirmed');
  return result;
 };
}
export function createManualExcursionHost({origin,authenticate,service,isReady}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||[authenticate,service,isReady].some(f=>typeof f!=='function'))throw Error('Trusted owner excursion host required');
 const json=(b,status)=>Response.json(b,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==origin||u.pathname!=='/secure-admin/excursions/manual'||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='owner'||!str(actor.id,200))return json({error:'unauthorized'},401);
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const r=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await r.read();if(done)break;n+=value.byteLength;if(n>4096){await r.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{r.releaseLock()}
   b=JSON.parse(s);validate(b);
  }catch{return json({error:'invalid manual excursion request'},400)}
  try{const result=await service(actor,b);if(!['quote','requested','quote_changed','identity_review_required','conflict','closed_uncreated'].includes(result?.status))throw Error();return json(result,['quote','requested','closed_uncreated'].includes(result.status)?200:409)}catch{return json({error:'manual excursion unavailable'},503)}
 };
}
