import {standardQuote} from './standard-ride-pricing.mjs';
import {centralServiceDate} from './venue-billing.mjs';
import {manualStandardQuote} from './manual-standard-pricing.mjs';
const budgetOwner='rider-admin-manual';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const str=(v,n,min=0)=>typeof v==='string'&&v.trim()===v&&v.length>=min&&v.length<=n;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const point=address=>({address,name:null,placeId:null,lat:null,lng:null});
const phone=v=>String(v??'').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'');
function validate(d){
 return exact(d,['name','phone','pickup','dropoff','stops','scheduledFor','passengers','luggageCount','notes','manualTimeText','tracking'])&&str(d.name,120)&&str(d.phone,25)&&(!d.phone||/^\d{10}$/.test(phone(d.phone)))&&str(d.pickup,400,1)&&str(d.dropoff,400,1)&&Array.isArray(d.stops)&&d.stops.length<=3&&d.stops.every(s=>str(s,400,1))&&(d.scheduledFor===null||(str(d.scheduledFor,40,1)&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(d.scheduledFor)&&Number.isFinite(Date.parse(d.scheduledFor))))&&whole(d.passengers)&&d.passengers>=1&&d.passengers<=6&&whole(d.luggageCount)&&d.luggageCount<=6&&str(d.notes,500)&&str(d.manualTimeText,120)&&typeof d.tracking==='boolean';
}
const patchKeys=['name','phone','pickup','dropoff','stops','scheduledFor','passengers','luggageCount','notes','manualTimeText','tracking','fareCents','paymentMethod','passengerPhone'];
const validPatch=p=>p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length>0&&Object.keys(p).every(k=>patchKeys.includes(k));
const draftFor=b=>({name:b.rider?.name??'',phone:b.rider?.phone??'',pickup:b.pickup?.address,dropoff:b.dropoff?.address,stops:(b.stops??[]).map(s=>s.address),scheduledFor:b.scheduledFor??null,passengers:b.rider?.partySize??1,luggageCount:b.metadata?.luggageCount??0,notes:b.metadata?.notes??'',manualTimeText:b.metadata?.manualTimeText??'',tracking:b.metadata?.pricingOrigin==='MANUAL_LIVE'});
export function createSecureStandardEditService({coordinator,resolveRoute,resolveWindow,reviewedContactAvailable=false,clock=Date.now}={}){
 if(!coordinator||[resolveRoute,resolveWindow,clock].some(f=>typeof f!=='function'))throw Error('Trusted driver edit required');
 return async(actor,input)=>{
  const now=clock(),partial=Object.hasOwn(input??{},'patch');
  if(actor?.role!=='owner'||!id(input?.id)||!id(input.commandId)||!whole(input.expectedRevision)||!(partial?validPatch(input.patch):validate(input?.draft)))throw Error('Invalid edit');
  const row=await coordinator.readDriverStandard(actor,input.id),before=row?.booking;
  if(!before||row.revision!==input.expectedRevision)return {status:'conflict'};
  const terms=partial?Object.fromEntries(Object.entries(input.patch).filter(([k])=>['fareCents','paymentMethod'].includes(k))):{};
  if(Object.keys(terms).length&&((Object.hasOwn(terms,'fareCents')&&!whole(terms.fareCents))||(Object.hasOwn(terms,'paymentMethod')&&!['square','cash','cash_app','venmo'].includes(terms.paymentMethod))||Object.keys(input.patch).some(k=>!['fareCents','paymentMethod'].includes(k))))throw Error('Invalid financial correction');
  const passengerPhone=partial&&Object.hasOwn(input.patch,'passengerPhone')?input.patch.passengerPhone:undefined;
  if(passengerPhone!==undefined&&(!before.metadata?.venueSponsorshipRequired&&!before.venueBilling||typeof passengerPhone!=='string'||passengerPhone!==''&&!/^\d{10}$/.test(phone(passengerPhone))))throw Error('Invalid passenger contact');
  const d=partial?{...draftFor(before),...Object.fromEntries(Object.entries(input.patch).filter(([k])=>!['fareCents','paymentMethod','passengerPhone'].includes(k)))}:input.draft;if(!validate(d))throw Error('Invalid edit');
  // Never increase an open ride above current vehicle capacity. Preserve actual closed history and existing counts for unrelated corrections.
  if(!['COMPLETED','CANCELLED','DECLINED'].includes(before.status)&&d.passengers!==before.rider?.partySize&&d.passengers>4)return {status:'capacity_exceeded'};
  // A contact change must be handled by reviewed identity, never an edit of a booking.
  const contactChanged=phone(d.phone)!==phone(before.rider?.phone);
  if(contactChanged&&(!/^\d{10}$/.test(phone(d.phone))||before.metadata?.venueSponsorshipRequired===true||before.venueBilling||(before.rider?.riderId!=null?!reviewedContactAvailable:before.source!=='MANUAL')))return {status:'identity_review_required'};
  const type=d.scheduledFor===null?'ASAP':'RESERVATION',previousStops=(before.stops||[]).map(s=>s.address);
  const routeChanged=JSON.stringify([before.pickup?.address,before.dropoff?.address,previousStops,before.scheduledFor??null,before.type])!==JSON.stringify([d.pickup,d.dropoff,d.stops,d.scheduledFor,type]);
  const supplied=k=>!partial||Object.hasOwn(input.patch,k);
  const changes={rider:{...before.rider,...(contactChanged?{phone:phone(d.phone)}:{}),...(supplied('name')?{name:d.name}:{}),...(supplied('passengers')?{partySize:d.passengers}:{})},metadata:{...before.metadata,...(supplied('notes')?{notes:d.notes}:{}),...(supplied('luggageCount')?{luggageCount:d.luggageCount}:{}),...(supplied('manualTimeText')?{manualTimeText:d.manualTimeText}:{})}};
  if(passengerPhone!==undefined)changes.metadata.passengerPhone=phone(passengerPhone);
  if(Object.keys(terms).length)changes.terms=terms;
  let window;
  if(routeChanged){
   const pending=['REQUESTED','ACCEPTED'].includes(before.status);
   const active=['ENROUTE','ARRIVED','PICKED_UP'].includes(before.status);
   const closed=['COMPLETED','CANCELLED','DECLINED'].includes(before.status);
   if(!pending&&!active&&!closed)return {status:'conflict'};
   if(pending&&((type==='ASAP'&&before.source!=='MANUAL')||(type==='RESERVATION'&&Date.parse(d.scheduledFor)<=now)))return {status:'conflict'};
   // Historical and active amendments must not implicitly change the service schedule.
   if(!pending&&(type!==before.type||d.scheduledFor!==(before.scheduledFor??null)))return {status:'conflict'};
   const manual=before.source==='MANUAL',paymentMethod=before.metadata?.paymentPreference==='card'?'card':'cash',airportOverride=['auto','yes','no'].includes(before.metadata?.airportOverride)?before.metadata.airportOverride:'auto';
   const scheduledMs=d.scheduledFor===null?(!pending&&Number.isFinite(Date.parse(before.createdAt))?Date.parse(before.createdAt):now):Date.parse(d.scheduledFor);
   const key=await hash(['owner-edit-v2',centralServiceDate(scheduledMs),d.pickup,d.dropoff,d.stops,d.scheduledFor,manual,airportOverride,paymentMethod,d.tracking]);
   const entry=await coordinator.beginStandardQuote(budgetOwner,key);let q=entry?.quote;
   if(entry?.state==='new'){
    const route=await resolveRoute({pickup:point(d.pickup),dropoff:point(d.dropoff),stops:d.stops.map(point),owner:budgetOwner,origin:type==='ASAP'&&d.tracking?'MANUAL_LIVE':'HQ'});
    q=manual?manualStandardQuote({route,airportOverride,scheduledMs}):standardQuote({scheduledMs:Date.parse(d.scheduledFor),paymentMethod,route});
    if(!await coordinator.completeStandardQuote(budgetOwner,key,entry.token,q))throw Error('Quote expired');
   }else if(entry?.state!=='ready')throw Error('Quote processing');
   if(input.estimateCents!==q.estimateCents)return {status:'quote_changed',estimateCents:q.estimateCents};
   const points=q.verifiedPoints;
   const verified=(p,address)=>{if(p?.address!==address||!str(p.placeId,300,1)||!Number.isFinite(p.lat)||Math.abs(p.lat)>90||!Number.isFinite(p.lng)||Math.abs(p.lng)>180)throw Error('Unverified route point');return p};
   if(!Array.isArray(points?.stops)||points.stops.length!==d.stops.length)throw Error('Invalid itinerary');
   Object.assign(changes,{type,scheduledFor:d.scheduledFor,pickup:{...verified(points.pickup,d.pickup),gate:before.pickup?.gate||''},dropoff:verified(points.dropoff,d.dropoff),stops:points.stops.map((p,i)=>verified(p,d.stops[i])),metrics:{miles:q.miles,minutes:Math.max(1,q.minutes)},pricing:{...before.pricing,estimate:q.estimateCents/100,travelFee:q.travelFeeCents/100}});
   Object.assign(changes.metadata,{estimateFare:q.estimateCents/100,estimateMiles:q.miles,estimateMinutes:q.minutes,estimateTravelFee:q.travelFeeCents/100,estimateStopFee:(q.stopFeeCents??0)/100,estimateBase:q.baseCents===undefined?null:q.baseCents/100,estimateIsExtended:q.extendedTrip,estimateAvailabilityConfirmationRequired:q.extendedTrip,verifiedPositioningMinutes:q.positioningMinutes,extendedTrip:q.extendedTrip,availabilityConfirmationRequired:q.extendedTrip,planBy:manual?'pickup':before.metadata?.planBy||'pickup',...(q.origin?{pricingOrigin:q.origin}:{})});
   if(before.status==='ACCEPTED'||active)window=await resolveWindow({booking:{...before,...changes},actor,now});
  }
  return coordinator.editDriverStandard(actor,{id:input.id,expectedRevision:input.expectedRevision,commandId:input.commandId,changes,...(window?{window}:{})});
 };
}
export function createSecureStandardEditHost({origin,authenticate,service,isReady}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||[authenticate,service,isReady].some(f=>typeof f!=='function'))throw Error('Trusted edit service required');
 const json=(b,status)=>Response.json(b,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 return async(req,env)=>{
  const u=new URL(req.url);if(!isReady(env)||u.origin!==origin||u.pathname!=='/secure-admin/standard-bookings/edit'||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='owner'||typeof actor.id!=='string'||!actor.id)return json({error:'unauthorized'},401);
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4096){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
   b=JSON.parse(s);if(!(exact(b,['id','expectedRevision','commandId','draft','estimateCents'])&&validate(b.draft)||exact(b,['id','expectedRevision','commandId','patch','estimateCents'])&&validPatch(b.patch))||!id(b.id)||!id(b.commandId)||!whole(b.expectedRevision)||!(b.estimateCents===null||whole(b.estimateCents)))throw Error();
  }catch{return json({error:'invalid edit'},400)}
  try{
   const r=await service({role:'owner',id:actor.id},b);
   if(r?.status==='updated')return json({status:'updated',revision:r.revision},200);
   if(r?.status==='quote_changed')return json({status:'quote_changed',estimateCents:r.estimateCents},409);
   if(r?.status==='capacity_exceeded')return json({status:r.status,code:'PASSENGER_CAPACITY_EXCEEDED',maxPassengers:4},409);
   if(['identity_review_required','conflict','not_found'].includes(r?.status))return json({status:r.status},409);
   throw Error();
  }catch{return json({error:'edit unavailable'},503)}
 };
}
