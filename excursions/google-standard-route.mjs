// Server-only Google Routes implementation for the existing BRC routing service.
// Never ship the key to a browser or expose this resolver as an unauthenticated endpoint.
// A caller must reserve a configured request budget before resolving routes.
const root='https://routes.googleapis.com/directions/v2:computeRoutes';
// Preserve the permanent fare calculator / ride-request endpoint-name policy.
// Only classify the actual address sent to Google after exact geocoding; never
// use caller-provided display names, types, coordinates or pricing flags.
// Reviewed provider IDs remain an additional, stronger match when configured.
const eventKeywords=['paycom center','riverwind casino','lucky star','gaylord family oklahoma memorial stadium','boone pickens stadium','chickasaw bricktown ballpark','memorial stadium','ou stadium','osu stadium'];
const airportKeywords=['airport','will rogers'];
const matches=(a,keywords)=>keywords.some(k=>a.address.toLowerCase().includes(k));
const finite=(v,n)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=n;
const pos=p=>p&&finite(p.lat,90)&&finite(p.lng,180);
const location=p=>({location:{latLng:{latitude:p.lat,longitude:p.lng}}});
const address=p=>{if(typeof p?.address!=='string'||!p.address.trim()||p.address.length>400)throw Error('Invalid address');return {address:p.address}};
const coord=p=>{const a={lat:p?.latLng?.latitude,lng:p?.latLng?.longitude};if(!pos(a))throw Error('Verified coordinates absent');return a};
const duration=v=>{if(typeof v!=='string'||!/^\d+(?:\.\d+)?s$/.test(v))throw Error('Invalid route duration');const n=Number(v.slice(0,-1))/60;if(!Number.isFinite(n)||n<0)throw Error('Invalid duration');return n};
function distance(v){if(typeof v!=='number'||!Number.isFinite(v)||v<0)throw Error('Invalid route distance');return v/1609.34;}
function haversine(a,b){const rad=d=>d*Math.PI/180,lat=rad(b.lat-a.lat),lng=rad(b.lng-a.lng);const h=Math.sin(lat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(lng/2)**2;return 6378137*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))))/1609.34;}
const geocoded=g=>{if(!g||g.partialMatch===true||(g.geocoderStatus?.code??0)!==0||typeof g.placeId!=='string'||!g.placeId||!Array.isArray(g.type))throw Error('Exact resolved address required');return g};
export function createGoogleStandardRouteResolver({apiKey,routeTransport,hq,eventPlaceIds=[],airportPlaceIds=[],reserveBudget,resolvePositionOrigin,request=globalThis.fetch}={}){
 if((typeof routeTransport!=='function'&&(typeof apiKey!=='string'||!apiKey.trim()))||!pos(hq)||!Array.isArray(eventPlaceIds)||!Array.isArray(airportPlaceIds)||[...eventPlaceIds,...airportPlaceIds].some(x=>typeof x!=='string'||!x)||typeof reserveBudget!=='function'||typeof request!=='function')throw Error('Trusted routing configuration required');
 const events=new Set(eventPlaceIds),airports=new Set(airportPlaceIds);
 async function route(origin,destination,intermediates=[],geocode=false){
  const fields=['routes.distanceMeters','routes.duration','routes.legs.startLocation','routes.legs.endLocation'];if(geocode)fields.push('geocodingResults');
  const body={origin,destination,intermediates,travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE',computeAlternativeRoutes:false,languageCode:'en-US',units:'IMPERIAL'};
  const res=routeTransport?await routeTransport(geocode?'passenger':'standard',body):await request(root,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json','X-Goog-Api-Key':apiKey,'X-Goog-FieldMask':fields.join(',')},body:JSON.stringify(body)});
  if(!res.ok){await res.body?.cancel();throw Error('Routing unavailable')}
  const data=await res.json(),r=data?.routes?.[0];if(!r||!Array.isArray(r.legs)||r.legs.length!==intermediates.length+1)throw Error('Route unavailable');
  return {miles:distance(r.distanceMeters),minutes:duration(r.duration),legs:r.legs,geocoding:data.geocodingResults};
 }
 return async({pickup,dropoff,stops,owner,origin}={})=>{
  if(!['HQ','MANUAL_LIVE'].includes(origin)||!Array.isArray(stops)||stops.length>3||(origin==='MANUAL_LIVE'&&typeof resolvePositionOrigin!=='function'))throw Error('Trusted route origin required');
  const live=origin==='MANUAL_LIVE'?await resolvePositionOrigin():null,position=pos(live)?live:hq,source=pos(live)?'LIVE':'HQ';
  const a=address(pickup),b=address(dropoff),mid=stops.map(address);
  // Reserve all three calls before any external request, even if a call fails.
  if(await reserveBudget({owner,calls:3})!==true)throw Error('Routing budget unavailable');
  const passenger=await route(a,b,mid,true);
  const start=coord(passenger.legs[0].startLocation),end=coord(passenger.legs.at(-1).endLocation);
  const gp=geocoded(passenger.geocoding?.origin),gd=geocoded(passenger.geocoding?.destination);
  const intermediate=passenger.geocoding?.intermediates||[];
  if(!Array.isArray(intermediate)||intermediate.length!==mid.length)throw Error('Unverified stops');
  const stopPoints=stops.map((s,i)=>{
   const g=geocoded(intermediate.find(x=>(x.intermediateWaypointRequestIndex??0)===i));
   if(s.placeId&&s.placeId!==g.placeId)throw Error('Stop address changed');
   return {address:s.address,placeId:g.placeId,...coord(passenger.legs[i].endLocation)};
  });
  if((pickup.placeId&&pickup.placeId!==gp.placeId)||(dropoff.placeId&&dropoff.placeId!==gd.placeId))throw Error('Selected address changed');
  const [positioning,returning]=await Promise.all([route(location(position),location(start)),route(location(end),location(hq))]);
  return {verified:true,origin:source,airport:[gp,gd].some(g=>g.type.includes('airport')||airports.has(g.placeId))||[a,b].some(x=>matches(x,airportKeywords)),event:[gp,gd].some(g=>events.has(g.placeId))||[a,b].some(x=>matches(x,eventKeywords)),
   passengerMiles:passenger.miles,passengerMinutes:passenger.minutes,pickupDistanceMiles:haversine(position,start),
   positioningMiles:positioning.miles,positioningMinutes:positioning.minutes,returnMiles:returning.miles,returnMinutes:returning.minutes,
   verifiedPoints:{pickup:{address:pickup.address,placeId:gp.placeId,...start},dropoff:{address:dropoff.address,placeId:gd.placeId,...end},stops:stopPoints}};
 };
}
