// Owner-assisted standard ride creation. Canonical price and location come
// from private server adapters, and an unreviewed phone never claims a profile.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
import {centralServiceDate} from './venue-billing.mjs';
import {manualStandardQuote} from './manual-standard-pricing.mjs';
const budgetOwner='rider-admin-manual';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const str=(v,n,min=1)=>typeof v==='string'&&v.trim()===v&&v.length>=min&&v.length<=n;
const whole=n=>Number.isSafeInteger(n)&&n>=0;
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const point=address=>({address,name:null,placeId:null,lat:null,lng:null});
const draftKeys=['phone','name','pickup','dropoff','stops','scheduledFor','passengers','notes','airport','tracking','gate','luggageCount'];
const MAX_RIDE_PASSENGERS=4;
function validDraft(d,now,quoteOnly=false,historical=false){
 return (exact(d,draftKeys)||exact(d,[...draftKeys,'venueSponsorshipRequired'])&&d.venueSponsorshipRequired===true)&&(quoteOnly&&d.phone===''||!!normalizeRiderPhone(d.phone))&&str(d.name,120,0)&&str(d.pickup,400)&&str(d.dropoff,400)&&Array.isArray(d.stops)&&d.stops.length<=3&&d.stops.every(s=>str(s,400))&&
 (d.scheduledFor===null||(typeof d.scheduledFor==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(d.scheduledFor)&&Date.parse(d.scheduledFor)>now))&&Number.isSafeInteger(d.passengers)&&d.passengers>=1&&d.passengers<=(historical?6:MAX_RIDE_PASSENGERS)&&str(d.notes,500,0)&&str(d.gate,250,0)&&Number.isSafeInteger(d.luggageCount)&&d.luggageCount>=0&&d.luggageCount<=6&&['auto','yes','no'].includes(d.airport)&&typeof d.tracking==='boolean';
}
// Bounded classifications only. Never propagate provider text, addresses,
// identity, credentials, or raw exceptions to the owner-facing response.
class ManualQuoteFailure extends Error {
 constructor(code){super('manual dispatch unavailable');this.code=code;}
}
const quoteRouteCode=error=>{
 const message=error instanceof Error?error.message:'';
 if(message==='Routing budget unavailable')return 'QUOTE_ROUTE_BUDGET';
 if(['Exact resolved address required','Unverified stops','Stop address changed','Selected address changed','Verified coordinates absent'].includes(message))return 'QUOTE_ROUTE_VERIFICATION';
 if(['Route unavailable','Invalid route duration','Invalid route distance'].includes(message))return 'QUOTE_ROUTE_RESPONSE';
 return 'QUOTE_ROUTE_UNAVAILABLE';
};
const sourceRef=v=>typeof v==='string'&&/^AC[A-Za-z0-9_-]{1,126}$/.test(v);
function validHistoricalVenue(input,now){
 if(!exact(input,['action','draft','sourceReference','serviceDate','confirmedCompleted','sponsor'])||input.action!=='historicalVenueImport'||!sourceRef(input.sourceReference)||input.confirmedCompleted!==true||input.serviceDate!==centralServiceDate(now))return false;
 const d=input.draft,s=input.sponsor;
 const sponsorKeys=['accountId','manualRequesterPhone','requesterVerified','sponsorshipConfirmed','reviewedFareCents',...(Object.hasOwn(s??{},'aboveThresholdApproved')?['aboveThresholdApproved']:[])];
 return validDraft(d,now,false,true)&&d.scheduledFor===null&&d.tracking===false&&d.venueSponsorshipRequired===true&&exact(s,sponsorKeys)&&typeof s.accountId==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s.accountId)&&typeof s.manualRequesterPhone==='string'&&/^\+1[0-9]{10}$/.test(s.manualRequesterPhone)&&normalizeRiderPhone(d.phone)===s.manualRequesterPhone&&s.requesterVerified===true&&s.sponsorshipConfirmed===true&&whole(s.reviewedFareCents)&&s.reviewedFareCents>0&&(!Object.hasOwn(s,'aboveThresholdApproved')||s.aboveThresholdApproved===true);
}
const projection=q=>Object.fromEntries(['estimateCents','baseCents','mileageCents','stopFeeCents','emptyMiles','operatingFloorCents','travelFeeCents','miles','minutes','extendedTrip','origin'].map(k=>[k,q[k]]));
export function createManualStandardBookingService({coordinator,resolveRoute,resolveReviewedRider,clock=Date.now}={}){
 if(!coordinator||typeof resolveRoute!=='function'||typeof resolveReviewedRider!=='function'||typeof clock!=='function')throw Error('Trusted manual dispatch required');
 async function quote(d,now){
  const scheduledMs=d.scheduledFor===null?now:Date.parse(d.scheduledFor);
  let key,entry;
  try{
   key=await hash(['manual-quote-v2',centralServiceDate(scheduledMs),d.pickup,d.dropoff,d.stops,d.scheduledFor,d.airport,d.tracking]);
   entry=await coordinator.beginStandardQuote(budgetOwner,key);
  }catch{throw new ManualQuoteFailure('QUOTE_CACHE_READ_UNAVAILABLE')}
  if(entry?.state==='ready')return entry.quote;
  if(entry?.state==='pending')throw new ManualQuoteFailure('QUOTE_PENDING');
  if(entry?.state!=='new')throw new ManualQuoteFailure('QUOTE_CACHE_READ_UNAVAILABLE');
  let route,q;
  try{route=await resolveRoute({pickup:point(d.pickup),dropoff:point(d.dropoff),stops:d.stops.map(point),owner:budgetOwner,origin:d.scheduledFor===null&&d.tracking?'MANUAL_LIVE':'HQ'})}catch(e){throw new ManualQuoteFailure(quoteRouteCode(e))}
  try{q=manualStandardQuote({route,airportOverride:d.airport,scheduledMs})}catch{throw new ManualQuoteFailure('QUOTE_PRICING_UNAVAILABLE')}
  let completed;try{completed=await coordinator.completeStandardQuote(budgetOwner,key,entry.token,q)}catch{throw new ManualQuoteFailure('QUOTE_CACHE_WRITE_UNAVAILABLE')}
  if(completed!==true)throw new ManualQuoteFailure('QUOTE_LEASE_EXPIRED');
  return q;
 }
 return async(actor,input)=>{
  const now=clock(),d=input?.draft;
  if(actor?.role!=='owner'||typeof actor.id!=='string'||!actor.id||!whole(now)||!validDraft(d,now,input?.action==='quote',input?.action==='historicalVenueImport'))throw Error('Invalid manual request');
  if(input.action==='quote')return {status:'quote',...projection(await quote(d,now))};
  if(input.action==='historicalVenueImport'){
   if(!validHistoricalVenue(input,now)||typeof coordinator.findHistoricalVenue!=='function'||typeof coordinator.importHistoricalVenue!=='function')throw Error('Verified historical import required');
   const bookingId='BR-manual-historical-'+await hash([input.sponsor.accountId,input.sourceReference]);
   const draftHash=await hash(input);
   const old=await coordinator.findHistoricalVenue(actor,bookingId,draftHash,input.sourceReference);if(old)return old;
   // Server quote supplies verified geometry only. Actual approved historical
   // fare comes from the reviewed sponsor, not a current route price.
   const q=await quote(d,now),points=q.verifiedPoints,fare=input.sponsor.reviewedFareCents,ts=new Date(now).toISOString();
   const verified=(p,address)=>{if(p?.address!==address||!str(p.placeId,300)||!Number.isFinite(p.lat)||Math.abs(p.lat)>90||!Number.isFinite(p.lng)||Math.abs(p.lng)>180)throw Error('Unverified actual route');return p};
   if(!Array.isArray(points?.stops)||points.stops.length!==d.stops.length)throw Error('Verified actual route unavailable');
   const booking={id:bookingId,source:'MANUAL',type:'ASAP',status:'REQUESTED',createdAt:ts,updatedAt:ts,scheduledFor:null,
    pickup:{...verified(points.pickup,d.pickup),gate:d.gate},dropoff:verified(points.dropoff,d.dropoff),stops:points.stops.map((p,i)=>verified(p,d.stops[i])),
    rider:{riderId:null,name:d.name,phone:normalizeRiderPhone(d.phone).slice(2),partySize:d.passengers},pricing:{estimate:fare/100},metrics:{miles:q.miles,minutes:q.minutes},metadata:{venueSponsorshipRequired:true,historicalSourceReference:input.sourceReference,historicalRouteEstimate:true,notes:d.notes,estimateFare:fare/100,planBy:'pickup',luggageCount:d.luggageCount,identityReviewRequired:true}};
   return coordinator.importHistoricalVenue(actor,{booking,draftHash,sourceReference:input.sourceReference,serviceDate:input.serviceDate,sponsor:input.sponsor});
  }
  if(input.action!=='create'||!id(input.requestId)||!whole(input.estimateCents))throw Error('Invalid manual submission');
  const bookingId='BR-manual-'+await hash([actor.id,input.requestId]),draftHash=await hash(d);
  const old=await coordinator.findManualStandard(actor,bookingId,draftHash);if(old)return old;
  const q=await quote(d,now);
  if(q.estimateCents!==input.estimateCents)return {status:'quote_changed',...projection(q)};
  const phone=normalizeRiderPhone(d.phone),identity=await resolveReviewedRider(actor,phone);
  if(identity&&(!/^rider-[A-Za-z0-9_-]{1,122}$/.test(identity.riderId)||identity.phone!==phone))throw Error('Reviewed identity mismatch');
  const owner=identity?.riderId??null;
  const ts=new Date(now).toISOString(),points=q.verifiedPoints;
  const verified=(p,address)=>{if(p?.address!==address||!str(p.placeId,300)||!Number.isFinite(p.lat)||Math.abs(p.lat)>90||!Number.isFinite(p.lng)||Math.abs(p.lng)>180)throw Error('Route point not verified');return p};
  if(!Array.isArray(points?.stops)||points.stops.length!==d.stops.length)throw Error('Verified itinerary unavailable');
  const booking={id:bookingId,source:'MANUAL',type:d.scheduledFor?'RESERVATION':'ASAP',status:'REQUESTED',createdAt:ts,updatedAt:ts,scheduledFor:d.scheduledFor,
   pickup:{...verified(points.pickup,d.pickup),gate:d.gate},dropoff:verified(points.dropoff,d.dropoff),stops:points.stops.map((p,i)=>verified(p,d.stops[i])),
   rider:{riderId:owner,name:d.name,phone:phone.slice(2),partySize:d.passengers},pricing:{estimate:q.estimateCents/100,travelFee:q.travelFeeCents/100},metrics:{miles:q.miles,minutes:q.minutes},
   metadata:{...(d.venueSponsorshipRequired===true?{venueSponsorshipRequired:true}:{}),notes:d.notes,estimateFare:q.estimateCents/100,estimateMiles:q.miles,estimateMinutes:q.minutes,estimateBase:q.baseCents/100,estimateStopFee:q.stopFeeCents/100,estimateTravelFee:q.travelFeeCents/100,estimateIsExtended:q.extendedTrip,planBy:'pickup',luggageCount:d.luggageCount,pricingOrigin:q.origin,airportOverride:d.airport,verifiedPositioningMinutes:q.positioningMinutes,extendedTrip:q.extendedTrip,availabilityConfirmationRequired:q.extendedTrip,identityReviewRequired:owner===null}};
  return coordinator.createManualStandard(actor,owner,draftHash,booking);
 };
}
export function createManualStandardBookingHost({origin,authenticate,service,isReady,clock=Date.now}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||[authenticate,service,isReady,clock].some(f=>typeof f!=='function'))throw Error('Trusted manual dispatch required');
 const json=(b,status)=>Response.json(b,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 return async(req,env)=>{
  const u=new URL(req.url);if(!isReady(env)||u.origin!==origin||u.pathname!=='/secure-admin/standard-bookings/manual'||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='owner'||typeof actor.id!=='string'||!actor.id)return json({error:'unauthorized'},401);
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4096){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
   b=JSON.parse(s);const keys=b?.action==='quote'?['action','draft']:['action','draft','requestId','estimateCents'];
   if(b?.action==='historicalVenueImport'){if(!validHistoricalVenue(b,clock()))throw Error()}
   else if(exact(b,keys)&&['quote','create'].includes(b.action)&&Number.isSafeInteger(b.draft?.passengers)&&b.draft.passengers>MAX_RIDE_PASSENGERS)return json({error:'passenger capacity exceeded',code:'PASSENGER_CAPACITY_EXCEEDED',maxPassengers:MAX_RIDE_PASSENGERS},400);
   else if(!exact(b,keys)||!['quote','create'].includes(b.action)||!validDraft(b.draft,clock(),b.action==='quote')||(b.action==='create'&&(!id(b.requestId)||!whole(b.estimateCents))))throw Error();
  }catch{return json({error:'invalid manual request'},400)}
  try{const r=await service({role:'owner',id:actor.id},b);if(!['quote','quote_changed','requested','completed','conflict'].includes(r?.status))throw Error();return json(r,r.status==='quote_changed'||r.status==='conflict'?409:200)}catch(e){return json({error:'manual dispatch unavailable',...(e instanceof ManualQuoteFailure?{code:e.code}:{})},503)}
 };
}

