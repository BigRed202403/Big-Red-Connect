import {createProductionStaticPageLoader} from './production-static-page-loader.mjs';
const pages=['/rider-login.html','/rider/rider.html','/rider/myride.html','/rider/profile.html','/rider/ride-request.html','/command-center.html','/admin-driver.html'];
const configured=v=>typeof v==='string'&&v.length>0;
export async function checkProductionConnections(env,{fetcher=fetch}={}){
 const result={status:'connections',square:'not_configured',locations:[],pages:0,maps:false,quo:configured(env.QUO_WEBHOOK_SECRET),paymentEnabled:env.EXCURSION_LIVE_PAYMENT_ENABLED==='true'};
 if(env.EXCURSION_ENVIRONMENT!=='production'||result.paymentEnabled||env.EXCURSION_MIGRATION_EXECUTE_ENABLED==='true')return {status:'unavailable'};
 try{result.maps=(await env.PRIVATE_ROUTING?.status())?.configured===true;}catch{/* missing or unavailable private routing binding */}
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
