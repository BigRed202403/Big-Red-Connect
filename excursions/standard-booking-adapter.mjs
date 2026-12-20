// Private service adapter. Never call the public legacy bookings API here.
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const ownerId=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const cents=v=>Number.isSafeInteger(v)&&v>=0;
const measure=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const point=p=>({address:p.address,name:p.name,placeId:p.placeId,lat:p.lat,lng:p.lng});
export function createStandardBookingAdapter({coordinator,profileStore,resolveQuote,clock=Date.now}={}){
 if(!coordinator||typeof profileStore?.get!=='function'||typeof resolveQuote!=='function'||typeof clock!=='function'||['findStandardRequest','createOwnedStandard','readOwnedStandard','listOwnedStandard','cancelOwnedStandard'].some(k=>typeof coordinator[k]!=='function'))throw Error('Trusted standard booking adapter unavailable');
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
   const quote=await resolveQuote({draft,owner,now});
   // Server-resolved mileage, duration, travel fee, and final rider-visible estimate.
   // Estimate is not a settlement or authorization; driver still confirms availability.
   if(quote?.verified!==true||!cents(quote.estimateCents)||!cents(quote.travelFeeCents)||!measure(quote.miles)||!measure(quote.minutes)||quote.minutes<=0||typeof quote.extendedTrip!=='boolean')throw Error('Verified route pricing unavailable');
   if(Math.round(draft.estimatedFare*100)!==quote.estimateCents)return {status:'conflict'};
   const bookingId='BR-secure-'+await digest(['standard-booking-v1',owner,requestId]);
   const timestamp=new Date(now).toISOString();
   const booking={id:bookingId,type:'RESERVATION',status:'REQUESTED',createdAt:timestamp,updatedAt:timestamp,
    pickup:{...point(draft.pickup),gate:draft.pickup.gate},dropoff:point(draft.dropoff),stops:draft.stops.map(point),
    rider:{riderId:owner,name:typeof profile.name==='string'?profile.name:'',phone:normalizeRiderPhone(profile.phone).slice(2),partySize:draft.passengers},
    pricing:{estimate:quote.estimateCents/100,travelFee:quote.travelFeeCents/100,ratePlan:'RESERVATION'},
    metrics:{miles:quote.miles,minutes:quote.minutes},scheduledFor:draft.scheduledFor,source:'RIDE_REQUEST',
    metadata:{luggageCount:draft.luggageCount,planBy:draft.planBy,paymentPreference:draft.paymentMethod,notifyPref:['sms','push','both'].includes(profile.notifyPref)?profile.notifyPref:'both',extendedTrip:quote.extendedTrip,availabilityConfirmationRequired:quote.extendedTrip}};
   return coordinator.createOwnedStandard(owner,requestId,draftHash,booking);
  }
 });
}
export function standardBookingCoordinatorBinding(env){
 if(env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_SHARED_DISPATCH_READY!=='true'||env.EXCURSION_STANDARD_BOOKINGS_READY!=='true'||typeof env.RESERVATION_LOCK?.getByName!=='function')throw Error('Production standard booking coordinator unavailable');
 return env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY);
}
