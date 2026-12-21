// Production excursion quote inputs are explicit: a configured destination or
// a custom itinerary that the driver must review before taking payment.
import {createExcursionPricing} from './excursion-pricing-adapter.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const str=(v,n)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=n;
const windowValid=w=>Number.isSafeInteger(w?.fromMs)&&Number.isSafeInteger(w?.toMs)&&w.fromMs>=0&&w.toMs>w.fromMs;
const availableAt=(v,ms)=>!v.availabilityWindow||(Number.isSafeInteger(ms)&&ms>=v.availabilityWindow.fromMs&&ms<v.availabilityWindow.toMs);
const coord=p=>p&&Number.isFinite(p.lat)&&Math.abs(p.lat)<=90&&Number.isFinite(p.lng)&&Math.abs(p.lng)<=180;
function haversine(a,b){const r=d=>d*Math.PI/180;const h=Math.sin(r(b.lat-a.lat)/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(r(b.lng-a.lng)/2)**2;return 6378137*2*Math.asin(Math.sqrt(Math.min(1,h)))/1609.34}
export function reviewedExcursionVenues(raw){
 const venues=JSON.parse(raw);
 if(!Array.isArray(venues)||venues.length<1||venues.length>30||venues.some(v=>!id(v?.id)||v.id==='custom'||!str(v.label,100)||!Array.isArray(v.highDemandWindows)||v.highDemandWindows.some(w=>!windowValid(w))||(v.availabilityWindow!==undefined&&!windowValid(v.availabilityWindow)))||new Set(venues.map(v=>v.id)).size!==venues.length)throw Error('Reviewed venue configuration required');
 return venues.map(v=>({id:v.id,label:v.label,...(v.availabilityWindow?{availabilityWindow:{fromMs:v.availabilityWindow.fromMs,toMs:v.availabilityWindow.toMs}}:{}),highDemandWindows:v.highDemandWindows.map(w=>({fromMs:w.fromMs,toMs:w.toMs}))}));
}
export function createProductionExcursionPricing({venues,apiKey,routeTransport,hq,reserveBudget,request=globalThis.fetch}={}){
 if(!Array.isArray(venues)||!venues.length||(typeof routeTransport!=='function'&&!str(apiKey,4096))||!coord(hq)||typeof reserveBudget!=='function'||typeof request!=='function')throw Error('Trusted excursion pricing unavailable');
 const lookup=new Map(venues.map(v=>[v.id,v]));
 const highDemandWindows=venues.flatMap(v=>v.highDemandWindows.map(w=>({...w,venueId:v.id})));
 const quote=createExcursionPricing({highDemandWindows,resolveRoute:async({draft,actor})=>{
  const selection=draft.itinerary.venueId;
  if(selection!=='custom'&&(!lookup.has(selection)||!availableAt(lookup.get(selection),draft.pickupMs)))throw Error('Select an available reviewed excursion destination');
  if(!str(draft.itinerary.pickup,300)||await reserveBudget({owner:actor.id,calls:1})!==true)throw Error('Pickup route unavailable');
  const body={origin:{location:{latLng:{latitude:hq.lat,longitude:hq.lng}}},destination:{address:draft.itinerary.pickup},travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE',computeAlternativeRoutes:false};
  const res=routeTransport?await routeTransport('excursion',body):await request('https://routes.googleapis.com/directions/v2:computeRoutes',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json','X-Goog-Api-Key':apiKey,'X-Goog-FieldMask':'routes.legs.endLocation,geocodingResults.destination'},body:JSON.stringify(body)});
  if(!res.ok){await res.body?.cancel();throw Error('Pickup route unavailable')}
  const data=await res.json(),geo=data?.geocodingResults?.destination,point=data?.routes?.[0]?.legs?.[0]?.endLocation?.latLng;
  const pickup={lat:point?.latitude,lng:point?.longitude};
  if(!geo||geo.partialMatch===true||(geo.geocoderStatus?.code??0)!==0||!str(geo.placeId,300)||!coord(pickup))throw Error('Unverified pickup address');
  return {verified:true,pickupDistanceMiles:haversine(hq,pickup),venueIds:selection==='custom'?[]:[selection]};
 }});
 return async input=>{const pricing=await quote(input);const selected=input.draft.itinerary.venueId;return {...pricing,venueLabel:selected==='custom'?'Custom itinerary':lookup.get(selected).label}};
}
