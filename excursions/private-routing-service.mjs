// Private, fixed Google Routes capability. No public HTTP route or arbitrary URL.
const endpoint='https://routes.googleapis.com/directions/v2:computeRoutes';
const fields={
 standard:'routes.distanceMeters,routes.duration,routes.legs.startLocation,routes.legs.endLocation',
 passenger:'routes.distanceMeters,routes.duration,routes.legs.startLocation,routes.legs.endLocation,geocodingResults',
 excursion:'routes.duration,routes.legs.endLocation,geocodingResults.destination'
};
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>record(v)&&Object.keys(v).every(k=>keys.includes(k));
const finite=(v,max)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=max;
function waypoint(v){
 if(exact(v,['address'])&&typeof v.address==='string'&&v.address.trim()&&v.address.length<=400)return {address:v.address};
 const p=v?.location?.latLng;
 if(exact(v,['location'])&&exact(v.location,['latLng'])&&exact(p,['latitude','longitude'])&&finite(p.latitude,90)&&finite(p.longitude,180))return {location:{latLng:{latitude:p.latitude,longitude:p.longitude}}};
 throw Error('Invalid routing waypoint');
}
export function privateRoutingConfigured(env){return env?.BRC_PRIVATE_ROUTING_ENABLED==='true'&&typeof env.GOOGLE_MAPS_SERVER_KEY==='string'&&!!env.GOOGLE_MAPS_SERVER_KEY.trim();}
export async function computePrivateRoute(env,kind,input,request=globalThis.fetch){
 if(!privateRoutingConfigured(env)||!Object.hasOwn(fields,kind)||!exact(input,['origin','destination','intermediates']))throw Error('Private routing unavailable');
 const origin=waypoint(input.origin),destination=waypoint(input.destination),stops=input.intermediates??[];
 if(!Array.isArray(stops)||stops.length>3)throw Error('Invalid routing stops');
 const intermediates=stops.map(waypoint);
 if(kind==='passenger'&&[origin,destination,...intermediates].some(w=>!w.address))throw Error('Address routing required');
 if(kind==='standard'&&(!origin.location||!destination.location||intermediates.length))throw Error('Coordinate routing required');
 if(kind==='excursion'&&(!origin.location||!destination.address||intermediates.length))throw Error('Pickup routing required');
 const body={origin,destination,intermediates,travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE',computeAlternativeRoutes:false,languageCode:'en-US',units:'IMPERIAL'};
 try{
  const r=await request(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json','X-Goog-Api-Key':env.GOOGLE_MAPS_SERVER_KEY,'X-Goog-FieldMask':fields[kind]},body:JSON.stringify(body)});
  if(!r.ok){await r.body?.cancel();throw Error('Routing unavailable')}
  const data=await r.json();
  if(!record(data)||!Array.isArray(data.routes))throw Error('Routing unavailable');
  return data;
 }catch{throw Error('Routing unavailable')}
}
export function createPrivateRouteTransport(service){
 if(!service||typeof service.computeRoute!=='function')throw Error('Private routing binding unavailable');
 return async(kind,body)=> {
  try{return Response.json(await service.computeRoute(kind,{origin:body.origin,destination:body.destination,intermediates:body.intermediates??[]}));}
  catch{throw Error('Routing unavailable')}
 };
}
