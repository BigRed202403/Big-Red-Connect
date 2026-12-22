import {sharedLedgerEnabled} from './shared-payment-production-gate.mjs';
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
   let next=html.slice(0,head.index+head[0].length)+marker+html.slice(head.index+head[0].length);
   if(u.pathname==='/rider/myride.html'){
    next=next.replace('riderId=secureRideContext.profile.riderId;','riderId=secureRideContext.profile.riderId;window.__brcRefreshRiderExcursions?.();');
    next=next.replace('localStorage.removeItem(hiddenKey());}catch(e){}\n  loadRides();','localStorage.removeItem(hiddenKey());}catch(e){}\n  loadRides();window.__brcRefreshRiderExcursions?.();');
    next=next.replace('(list||[]).forEach(r=>{if(r&&r.id)set.add(String(r.id));});','(list||[]).forEach(r=>{if(r&&r.id)set.add(String(r.id));});window.__brcHideClearedExcursions?.(set);');
    next=next.replace('saveHiddenSet(set);\n  loadRides();\n}\n\nfunction canModify','saveHiddenSet(set);\n  loadRides();window.__brcRefreshRiderExcursions?.();\n}\n\nfunction canModify');
    next=next.replace('document.getElementById("clearHistoryBtn").onclick=()=>{};','document.getElementById("clearHistoryBtn").onclick=()=>{if(confirm("Hide all past rides from your history? (You can restore them later)"))clearHistory([]);};');
   }
   if(u.pathname==='/rider/myride.html'&&sharedLedgerEnabled(env)){
    const activeButton='<div class="ride-payment"><button type="button" class="btn btn-secondary" data-payment-booking="${encodeURIComponent(r.id)}">Review payment</button><div aria-live="polite"></div></div>';
    const activeStart=next.indexOf('function renderActive(r){'),activeEnd=next.indexOf('async function cancelRide(id)',activeStart);
    if(activeStart>=0&&activeEnd>activeStart){
     let active=next.slice(activeStart,activeEnd);
     active=active.replace('${estimateLineHtml(r)}','${estimateLineHtml(r)}\n      '+activeButton);
     active=active.replace('  drawMap(r);',`  box.onclick=async e=>{const b=e.target.closest('[data-payment-booking]');if(!b||b.disabled)return;b.disabled=true;try{const {showStandardRiderPayment}=await import('/excursions/standard-rider-payment-client.mjs');await showStandardRiderPayment(b.nextElementSibling,decodeURIComponent(b.dataset.paymentBooking))}catch{b.nextElementSibling.textContent='Payment status unavailable. Please try again or text RED.'}finally{b.disabled=false}};
  drawMap(r);`);
     next=next.slice(0,activeStart)+active+next.slice(activeEnd);
    }
    next=next.replace('window.__brcSecurePageRelease === true&&r.status==="COMPLETED"?','window.__brcSecurePageRelease === true&&["COMPLETED","CANCELLED"].includes(r.status)?');
   }
   const h=new Headers(upstream.headers);
   for(const key of ['Content-Length','Content-Encoding','ETag','Last-Modified','Age'])h.delete(key);
   h.set('Cache-Control','no-store, private');h.set('X-Content-Type-Options','nosniff');
   return new Response(next,{status:200,headers:h});
  }catch{return new Response('Rider service temporarily unavailable. Please text RED.',{status:503,headers:{'Cache-Control':'no-store, private'}})}
 };
}


