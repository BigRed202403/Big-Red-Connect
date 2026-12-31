// Existing Command Center manual pricing, not rider reservation pricing.
// The owner can select airport classification, but route facts are server-owned.
import {standardRate} from './standard-ride-pricing.mjs';
const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
export function manualStandardQuote({route,airportOverride,scheduledMs}={}){
 if(!['auto','yes','no'].includes(airportOverride)||route?.verified!==true||!['HQ','LIVE'].includes(route.origin)||!['passengerMiles','passengerMinutes','pickupDistanceMiles','positioningMiles','positioningMinutes','returnMiles','returnMinutes'].every(k=>valid(route[k]))||route.passengerMinutes<=0||!Array.isArray(route.verifiedPoints?.stops)||route.verifiedPoints.stops.length>3)throw Error('Verified manual pricing unavailable');
 const holiday=scheduledMs===undefined?false:standardRate({scheduledMs,airport:false,event:false}).baseType==='holiday';
 const base=holiday?20:(airportOverride==='yes'||(airportOverride==='auto'&&route.airport===true))?20:10,miles=Math.round(route.passengerMiles),minutes=Math.max(1,Math.round(route.passengerMinutes));
 const mileage=Math.max(0,Math.min(10,miles-10))*1.25+Math.max(0,miles-20),travelFee=miles>20?0:route.pickupDistanceMiles>15?20:route.pickupDistanceMiles>10?10:0,stopFee=route.verifiedPoints.stops.length*5;
 const normal=base+mileage+travelFee,emptyMiles=route.positioningMiles+route.returnMiles,emptyMinutes=route.positioningMinutes+route.returnMinutes;
 const extendedTrip=route.passengerMiles>60||route.passengerMinutes>75||(route.passengerMiles>20&&emptyMiles>40);
 const total=(extendedTrip?Math.round(Math.max(normal+emptyMiles*.35,(emptyMinutes+route.passengerMinutes)/60*40)/5)*5:normal)+stopFee;
 return {verified:true,estimateCents:Math.round(total*100),baseCents:base*100,mileageCents:Math.round(mileage*100),stopFeeCents:stopFee*100,emptyMiles,operatingFloorCents:Math.round((emptyMinutes+route.passengerMinutes)/60*40*100),travelFeeCents:travelFee*100,miles,minutes,extendedTrip,positioningMinutes:Math.ceil(route.positioningMinutes),origin:route.origin,verifiedPoints:route.verifiedPoints};
}
// The binding references the existing location reader; no public caller can set coordinates.
export function createTrustedManualPosition({locationService,clock=Date.now}={}){
 if(typeof locationService?.fetch!=='function')throw Error('Trusted location binding unavailable');
 return async()=>{
  try{const r=await locationService.fetch('https://location.internal/',{method:'GET',redirect:'error'});if(!r.ok)return null;
   const d=await r.json(),lat=d.lat??d.latitude??d.location?.lat,lng=d.lng??d.longitude??d.location?.lng,ts=d.updated||d.timestamp||d.lastUpdated,age=clock()-Date.parse(ts);
   if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lng)||Math.abs(lng)>180||!Number.isFinite(age)||age<0||age>=900000)return null;
   return {lat,lng};
  }catch{return null}
 };
}

