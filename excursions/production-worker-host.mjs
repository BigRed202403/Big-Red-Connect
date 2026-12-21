// Production Worker router. No generic public forwarding into private namespaces.
import {productionRiderAuthReady,PRODUCTION_LOGIN_PATH,PRODUCTION_QUO_PATH} from './production-rider-auth.mjs';
import {createRiderPageRelease} from './production-rider-page-release.mjs';
const riderRoutes=new Set(['/secure-rider/profile','/secure-rider/identity','/secure-rider/bookings','/secure-rider/excursions','/secure-rider/excursions/quote','/secure-rider/excursions/duration','/secure-rider/excursions/request','/secure-rider/excursions/payment','/secure-rider/excursions/cancel','/secure-rider/payment','/secure-rider/standard-payment/checkout']);
const pageRoutes=new Set(['/rider-login.html','/rider/rider.html','/rider/myride.html','/rider/profile.html','/rider/ride-request.html']);
const loginRoutes=new Set([PRODUCTION_LOGIN_PATH,...['/inbound-login.css','/inbound-login.js','/inbound/begin','/inbound/finish','/inbound/session','/inbound/renew','/inbound/logout'].map(p=>PRODUCTION_LOGIN_PATH+p)]);
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store, private'}});
const unavailable=()=>Response.json({error:'service unavailable'},{status:503,headers:{'Cache-Control':'no-store, private'}});
export function createProductionWorkerHost({origin,routeRiderAuth,loadPage,routeDriver,routeOperations}={}){
 if(typeof routeRiderAuth!=='function'||typeof loadPage!=='function')throw Error('Trusted production router required');
 const pages=createRiderPageRelease({origin,loadPage});
 return async(req,env)=>{
  const u=new URL(req.url);
  if(u.origin!==origin||env?.EXCURSION_ENVIRONMENT!=='production')return hidden();
  if(pageRoutes.has(u.pathname))return pages(req,env);
  if(loginRoutes.has(u.pathname)||riderRoutes.has(u.pathname)||u.pathname===PRODUCTION_QUO_PATH){
   if(!productionRiderAuthReady(env))return hidden();
   try{return await routeRiderAuth(req)}catch{return unavailable()}
  }
  if(u.pathname==='/secure-admin/standard-bookings'&&typeof routeDriver==='function'){
   if(env.EXCURSION_STANDARD_BOOKINGS_READY!=='true'||env.EXCURSION_SHARED_DISPATCH_READY!=='true'||env.EXCURSION_LEGACY_BOOKINGS_FENCED!=='true')return hidden();
   try{return await routeDriver(req,env)}catch{return unavailable()}
  }
  if(['/secure-admin/excursions/board','/secure-admin/excursions/timing','/secure-admin/excursions/review','/secure-admin/excursions/cancel','/secure-admin/excursions/refunds'].includes(u.pathname)&&typeof routeOperations==='function'){
   if(env.EXCURSION_SHARED_DISPATCH_READY!=='true'||env.EXCURSION_OPERATIONAL_TIMING_ENABLED!=='true')return hidden();
   try{return await routeOperations(req,env)}catch{return unavailable()}
  }
  return hidden();
 };
}

