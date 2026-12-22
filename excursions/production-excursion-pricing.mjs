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
export async function resolveProductionPickup({pickupAddress,actor,hq,reserveBudget,apiKey,routeTransport,request=globalThis.fetch}){
  if(!str(pickupAddress,300)||await reserveBudget({owner:actor.role==='owner'?'rider-admin-manual':actor.id,calls:1})!==true)throw Error('Pickup route unavailable');
  const body={origin:{location:{latLng:{latitude:hq.lat,longitude:hq.lng}}},destination:{address:pickupAddress},travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE',computeAlternativeRoutes:false};
  const res=routeTransport?await routeTransport('excursion',body):await request('https://routes.googleapis.com/directions/v2:computeRoutes',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json','X-Goog-Api-Key':apiKey,'X-Goog-FieldMask':'routes.duration,routes.legs.endLocation,geocodingResults.destination'},body:JSON.stringify(body)});
  if(!res.ok){await res.body?.cancel();throw Error('Pickup route unavailable')}
  const data=await res.json(),geo=data?.geocodingResults?.destination,point=data?.routes?.[0]?.legs?.[0]?.endLocation?.latLng;
  const pickup={lat:point?.latitude,lng:point?.longitude};
  if(!geo||geo.partialMatch===true||(geo.geocoderStatus?.code??0)!==0||!str(geo.placeId,300)||!coord(pickup))throw Error('Unverified pickup address');
  const seconds=data?.routes?.[0]?.duration;const minutes=typeof seconds==='string'&&/^\d+(?:\.\d+)?s$/.test(seconds)?Math.ceil(Number(seconds.slice(0,-1))/60):null;
  return {verified:true,pickupDistanceMiles:haversine(hq,pickup),...(Number.isSafeInteger(minutes)&&minutes>=0&&minutes<=180?{pickupTravelMinutes:minutes}:{})};
}
export function createProductionExcursionPricing({venues,apiKey,routeTransport,hq,reserveBudget,request=globalThis.fetch}={}){
 if(!Array.isArray(venues)||!venues.length||(typeof routeTransport!=='function'&&!str(apiKey,4096))||!coord(hq)||typeof reserveBudget!=='function'||typeof request!=='function')throw Error('Trusted excursion pricing unavailable');
 const lookup=new Map(venues.map(v=>[v.id,v]));
 const highDemandWindows=venues.flatMap(v=>v.highDemandWindows.map(w=>({...w,venueId:v.id})));
 const quote=createExcursionPricing({highDemandWindows,resolveRoute:async({draft,actor})=>{
  const selection=draft.itinerary.venueId;
  if(selection!=='custom'&&(!lookup.has(selection)||!availableAt(lookup.get(selection),draft.pickupMs)))throw Error('Select an available reviewed excursion destination');
  return {...await resolveProductionPickup({pickupAddress:draft.itinerary.pickup,actor,hq,reserveBudget,apiKey,routeTransport,request}),venueIds:selection==='custom'?[]:[selection]};
 }});
 return async input=>{const pricing=await quote(input);const selected=input.draft.itinerary.venueId;return {...pricing,venueLabel:selected==='custom'?'Custom itinerary':lookup.get(selected).label}};
}

// Advisory full itinerary drive time. The existing passenger-route RPC has a
// fixed Google endpoint and fields, and charges the shared routing budget once.
export function createProductionExcursionDuration({routeTransport,reserveBudget}={}){
 if(typeof routeTransport!=='function'||typeof reserveBudget!=='function')throw Error('Trusted route service required');
 const geocoded=g=>g&&g.partialMatch!==true&&(g.geocoderStatus?.code??0)===0&&str(g.placeId,300)&&Array.isArray(g.type)&&g.type.length>0;
 return async({pickup,dropoff,stops,actor})=>{
  if(!str(pickup,300)||!str(dropoff,300)||!Array.isArray(stops)||stops.length>3||stops.some(s=>!str(s,300))||!str(actor?.id,200))throw Error('Invalid itinerary');
  if(await reserveBudget({owner:actor.id,calls:1})!==true)throw Error('Routing budget unavailable');
  const body={origin:{address:pickup},destination:{address:dropoff},intermediates:stops.map(address=>({address}))};
  const res=await routeTransport('passenger',body);
  if(!res.ok){await res.body?.cancel();throw Error('Route unavailable')}
  const data=await res.json(),route=data?.routes?.[0],geo=data?.geocodingResults,mid=geo?.intermediates??[];
  if(!route||!Array.isArray(route.legs)||route.legs.length!==stops.length+1||!geocoded(geo?.origin)||!geocoded(geo?.destination)||!Array.isArray(mid)||mid.length!==stops.length||stops.some((_,i)=>!geocoded(mid.find(g=>(g.intermediateWaypointRequestIndex??0)===i)))||typeof route.duration!=='string'||!/^\d+(?:\.\d+)?s$/.test(route.duration))throw Error('Unverified itinerary');
  const drivingMinutes=Math.ceil(Number(route.duration.slice(0,-1))/60);
  if(!Number.isSafeInteger(drivingMinutes)||drivingMinutes<0||drivingMinutes>1440)throw Error('Route outside planning range');
  return {drivingMinutes};
 };
}
