import {createProductionStaticPageLoader} from './production-static-page-loader.mjs';
const pages=['/rider-login.html','/rider/rider.html','/rider/myride.html','/rider/profile.html','/rider/ride-request.html','/command-center.html','/admin-driver.html'];
const configured=v=>typeof v==='string'&&v.length>0;
export async function checkProductionConnections(env,{fetcher=fetch}={}){
 const result={status:'connections',square:'not_configured',locations:[],pages:0,maps:false,push:'not_configured',pushSubscriptions:0,quo:configured(env.QUO_WEBHOOK_SECRET),paymentEnabled:env.EXCURSION_LIVE_PAYMENT_ENABLED==='true'};
 if(env.EXCURSION_ENVIRONMENT!=='production'||result.paymentEnabled||env.EXCURSION_MIGRATION_EXECUTE_ENABLED==='true')return {status:'unavailable'};
 try{result.maps=(await env.PRIVATE_ROUTING?.status())?.configured===true;}catch{/* missing or unavailable private routing binding */}
 try{if(typeof env.PRIVATE_BOOKING_PUSH?.checkOwner==='function'){const p=await env.PRIVATE_BOOKING_PUSH.checkOwner();if(['not_configured','verified','credential_rejected','owner_alias_missing','unavailable'].includes(p?.status)&&Number.isSafeInteger(p.enabledPushSubscriptions)&&p.enabledPushSubscriptions>=0){result.push=p.status;result.pushSubscriptions=p.enabledPushSubscriptions;}}}catch{result.push='unavailable'}
 {const load=createProductionStaticPageLoader(env);const verified=await Promise.all(pages.map(async path=>{try{const r=await load(path);if(!r.ok||!r.headers.get('Content-Type')?.includes('text/html'))return false;const body=await r.text();return /<html[\s>]/i.test(body)&&(path==='/rider-login.html'||body.includes(path.startsWith('/rider/')?'window.__brcSecurePageRelease':'window.__brcSecureDriverRelease'));}catch{return false}}));result.pages=verified.filter(Boolean).length;}
 if(!configured(env.SQUARE_LIVE_ACCESS_TOKEN)||!/^\d{4}-\d{2}-\d{2}$/.test(env.SQUARE_LIVE_API_VERSION||''))return result;
 try{
  const r=await fetcher('https://connect.squareup.com/v2/locations',{method:'GET',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+env.SQUARE_LIVE_ACCESS_TOKEN,'Square-Version':env.SQUARE_LIVE_API_VERSION,Accept:'application/json'}});
  if(r.status===401||r.status===403){result.square='credential_rejected';return result;}
  if(!r.ok){result.square='unavailable';return result;}
  const v=await r.json();if(!Array.isArray(v.locations)||v.locations.length>100||v.errors?.length){result.square='unavailable';return result;}
  result.locations=v.locations.filter(l=>l.status==='ACTIVE'&&l.currency==='USD'&&typeof l.id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(l.id)&&typeof l.name==='string'&&l.name.length<=120).map(l=>({id:l.id,name:l.name}));
  result.square='verified';
 }catch{result.square='unavailable'}
 return result;
}

export const PRODUCTION_MAPS_SMOKE_OBJECT='production-maps-smoke-v1';
export function mapsSmokeEnabled(e){
 return e?.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_MAPS_SMOKE_ENABLED==='true'&&e.EXCURSION_MIGRATION_ENABLED==='true'&&e.EXCURSION_MIGRATION_EXECUTE_ENABLED==='false'&&e.EXCURSION_LIVE_PAYMENT_ENABLED==='false'&&e.EXCURSION_ROUTE_DAILY_CAP==='0'&&e.EXCURSION_ROUTE_RIDER_DAILY_CAP==='0';
}
// One permanent claim in an isolated named SQLite object. Persist it before
// crossing the RPC boundary. A failure, crash, or timeout consumes the attempt;
// never retry automatically. Fixed public-city coordinates, no customer data.
export async function runProductionMapsSmoke(env,storage){
 if(!mapsSmokeEnabled(env)||!storage?.sql||typeof storage.transactionSync!=='function'||typeof env.PRIVATE_ROUTING?.computeRoute!=='function')return {status:'unavailable'};
 const sql=storage.sql;
 const prior=storage.transactionSync(()=>{
  sql.exec("CREATE TABLE IF NOT EXISTS maps_smoke (id INTEGER PRIMARY KEY CHECK(id=1), status TEXT NOT NULL)");
  const rows=sql.exec("SELECT status FROM maps_smoke WHERE id=1").toArray();
  if(rows.length)return rows[0].status;
  sql.exec("INSERT INTO maps_smoke (id,status) VALUES (1,'attempted')");
  return null;
 });
 if(prior)return {status:prior};
 let status='failed';
 try{
  const v=await env.PRIVATE_ROUTING.computeRoute('standard',{origin:{location:{latLng:{latitude:35.4676,longitude:-97.5164}}},destination:{location:{latLng:{latitude:35.481,longitude:-97.531}}},intermediates:[]});
  const route=v?.routes?.[0];
  if(Number.isSafeInteger(route?.distanceMeters)&&route.distanceMeters>0&&typeof route.duration==='string'&&/^\d+(?:\.\d+)?s$/.test(route.duration)&&Number(route.duration.slice(0,-1))>0&&route.legs?.length===1)status='verified';
 }catch{/* no retries, no provider response or key exposed */}
 sql.exec("UPDATE maps_smoke SET status=? WHERE id=1",status);
 return {status};
}
