// Private service adapter. Never call the public legacy bookings API here.
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const ownerId=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const cents=v=>Number.isSafeInteger(v)&&v>=0;
const measure=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const point=(p,verified)=>{if(verified?.address!==p?.address||typeof verified.placeId!=='string'||!verified.placeId||!Number.isFinite(verified.lat)||Math.abs(verified.lat)>90||!Number.isFinite(verified.lng)||Math.abs(verified.lng)>180)throw Error('Verified waypoint unavailable');return {address:p.address,name:null,placeId:verified.placeId,lat:verified.lat,lng:verified.lng};};
export function createStandardBookingAdapter({coordinator,profileStore,resolveQuote,clock=Date.now}={}){
 if(!coordinator||typeof profileStore?.get!=='function'||typeof resolveQuote!=='function'||typeof clock!=='function'||['findStandardRequest','beginStandardQuote','completeStandardQuote','createOwnedStandard','readOwnedStandard','listOwnedStandard','cancelOwnedStandard'].some(k=>typeof coordinator[k]!=='function'))throw Error('Trusted standard booking adapter unavailable');
 return Object.freeze({
  readOwned:(owner,bookingId)=>coordinator.readOwnedStandard(owner,bookingId),
  listOwned:owner=>coordinator.listOwnedStandard(owner),
  cancelOwned:(owner,bookingId)=>coordinator.cancelOwnedStandard(owner,bookingId),
  async requestOwned(owner,requestId,draft){
   if(!ownerId(owner)||!id(requestId))throw Error('Invalid authenticated request');
   // Stable replay before route resolution, including after an uncertain response.
   const draftHash=await digest(draft);
   const existing=await coordinator.findStandardRequest(owner,requestId,draftHash);
   if(existing)return existing;
   const profile=JSON.parse(await profileStore.get('profile:'+owner));
   if(profile?.riderId!==owner||!normalizeRiderPhone(profile.phone))throw Error('Verified profile unavailable');
   const now=clock();
   if(!Number.isSafeInteger(now)||Date.parse(draft.scheduledFor)<=now)throw Error('Invalid schedule');
   const {estimatedFare:ignoredEstimate,...routeDraft}=draft;
   const routeHash=await digest(routeDraft);
   const entry=await coordinator.beginStandardQuote(owner,routeHash,now);
   let quote=entry?.quote;
   if(entry?.state==='new'){
    quote=await resolveQuote({draft:routeDraft,owner,now});
    if(!await coordinator.completeStandardQuote(owner,routeHash,entry.token,quote,clock()))throw Error('Quote expired');
   }else if(entry?.state!=='ready')throw Error('Quote processing; retry shortly');
   // Server-resolved mileage, duration, travel fee, and final rider-visible estimate.
   // Estimate is not a settlement or authorization; driver still confirms availability.
   if(quote?.verified!==true||!cents(quote.estimateCents)||!cents(quote.travelFeeCents)||!measure(quote.miles)||!measure(quote.minutes)||quote.minutes<=0||typeof quote.extendedTrip!=='boolean'||!cents(quote.positioningMinutes))throw Error('Verified route pricing unavailable');
   if(Math.round(draft.estimatedFare*100)!==quote.estimateCents)return {status:'quote_changed',estimateCents:quote.estimateCents};
   const points=quote.verifiedPoints;
   if(!Array.isArray(points?.stops)||points.stops.length!==draft.stops.length)throw Error('Verified itinerary unavailable');
   const bookingId='BR-secure-'+await digest(['standard-booking-v1',owner,requestId]);
   const timestamp=new Date(now).toISOString();
   const booking={id:bookingId,type:'RESERVATION',status:'REQUESTED',createdAt:timestamp,updatedAt:timestamp,
    pickup:{...point(draft.pickup,points.pickup),gate:draft.pickup.gate},dropoff:point(draft.dropoff,points.dropoff),stops:draft.stops.map((p,i)=>point(p,points.stops[i])),
    rider:{riderId:owner,name:typeof profile.name==='string'?profile.name:'',phone:normalizeRiderPhone(profile.phone).slice(2),partySize:draft.passengers},
    pricing:{estimate:quote.estimateCents/100,travelFee:quote.travelFeeCents/100,ratePlan:'RESERVATION'},
    metrics:{miles:quote.miles,minutes:quote.minutes},scheduledFor:draft.scheduledFor,source:'RIDE_REQUEST',
    metadata:{luggageCount:draft.luggageCount,planBy:draft.planBy,paymentPreference:draft.paymentMethod,notifyPref:['sms','push','both'].includes(profile.notifyPref)?profile.notifyPref:'both',extendedTrip:quote.extendedTrip,availabilityConfirmationRequired:quote.extendedTrip,verifiedPositioningMinutes:quote.positioningMinutes}};
   return coordinator.createOwnedStandard(owner,requestId,draftHash,booking);
  }
 });
}
export function standardBookingCoordinatorBinding(env){
 if(env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_SHARED_DISPATCH_READY!=='true'||env.EXCURSION_STANDARD_BOOKINGS_READY!=='true'||typeof env.RESERVATION_LOCK?.getByName!=='function')throw Error('Production standard booking coordinator unavailable');
 return env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY);
}
