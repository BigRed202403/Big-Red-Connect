// Controlled same-origin production page release. Legacy static pages are not
// edited at runtime until ALL dependent production services are ready.
import {productionRiderAuthReady} from './production-rider-auth.mjs';
const pages=new Set(['/rider-login.html','/rider/rider.html','/rider/myride.html','/rider/profile.html','/rider/ride-request.html']);
const flags=['EXCURSION_TRANSACTIONAL_PROFILE_READY','EXCURSION_STANDARD_BOOKINGS_READY','EXCURSION_SHARED_DISPATCH_READY','EXCURSION_LEGACY_BOOKINGS_FENCED','EXCURSION_STANDARD_DRIVER_READY','EXCURSION_STANDARD_MANUAL_READY','EXCURSION_STANDARD_FALLBACK_READY','EXCURSION_STANDARD_SETTLEMENT_ENABLED','EXCURSION_STANDARD_SETTLEMENT_READY','EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED','EXCURSION_LIVE_PAYMENT_ENABLED','EXCURSION_LIVE_PAYMENTS_READY','EXCURSION_RIDER_PAGES_READY'];
export function productionRiderPagesReady(env){return productionRiderAuthReady(env)&&flags.every(k=>env[k]==='true');}
const hidden=()=>new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
export function createRiderPageRelease({origin,loadPage}={}){
 if(typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||typeof loadPage!=='function')throw Error('Trusted static origin required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(u.origin!==origin||req.method!=='GET'||!pages.has(u.pathname))return hidden();
  const release=productionRiderPagesReady(env);
  // Once explicitly requested, a missing dependency cannot silently choose the old UI.
  if(env?.EXCURSION_RIDER_PAGES_READY==='true'&&!release)return new Response('Rider service temporarily unavailable. Please text RED.',{status:503,headers:{'Cache-Control':'no-store, private'}});
  if(release&&u.pathname==='/rider-login.html')return new Response(null,{status:303,headers:{Location:'/secure-rider/login','Cache-Control':'no-store, private'}});
  try{
   const upstream=await loadPage(u.pathname);
   if(!upstream?.ok||!upstream.headers.get('Content-Type')?.includes('text/html'))throw Error();
   if(!release)return upstream;
   const html=await upstream.text(),head=/<head(?:\s[^>]*)?>/i.exec(html);
   if(!head||html.includes('__brcSecurePageRelease = true;'))throw Error('Unexpected rider page');
   const marker='<script>window.__brcSecurePageRelease = true;</script>';
   const next=html.slice(0,head.index+head[0].length)+marker+html.slice(head.index+head[0].length);
   const h=new Headers(upstream.headers);
   for(const key of ['Content-Length','Content-Encoding','ETag','Last-Modified','Age'])h.delete(key);
   h.set('Cache-Control','no-store, private');h.set('X-Content-Type-Options','nosniff');
   return new Response(next,{status:200,headers:h});
  }catch{return new Response('Rider service temporarily unavailable. Please text RED.',{status:503,headers:{'Cache-Control':'no-store, private'}})}
 };
}


