import {venueManagerEnabled,venueManagerPath} from './venue-account-manager.mjs';
import {enhanceOwnerLed} from './owner-led-release.mjs';
import {venueOwnerEnabled} from './venue-owner-host.mjs';
import {venueOwnerPanelScript} from './venue-owner-ui.mjs';
import {enhanceSonaCommandCenter} from './command-center-availability.mjs';
import {enhanceCommandCenterRefresh} from './command-center-refresh-guard.mjs';
import {sharedLedgerOwnerAuthorized} from './shared-payment-production-gate.mjs';
import {manualExcursionActorAuthorized} from './manual-excursion-gate.mjs';
import {reviewedExcursionVenues} from './production-excursion-pricing.mjs';
// Inject into the existing protected Command Center script, not a public write page.
const ownerEditScript=`async function ownerPatchRide(button){
 const id=button.dataset.rideEdit,booking=state.bookings.find(b=>b.id===id);if(!booking||button.disabled)return;
 const field=prompt('Field to correct: pickup, dropoff, stops, name, phone, passengers, luggageCount, notes, scheduledFor, fareCents, paymentMethod, passengerPhone (sponsored only)');
 if(!['pickup','dropoff','stops','name','phone','passengers','luggageCount','notes','scheduledFor','fareCents','paymentMethod','passengerPhone'].includes(field))return;
 const current=field==='pickup'||field==='dropoff'?booking[field]?.address:field==='name'||field==='phone'?booking.rider?.[field]:field==='passengers'?booking.rider?.partySize:field==='stops'?(booking.stops||[]).map(s=>s.address).join('; '):field==='luggageCount'||field==='notes'||field==='passengerPhone'?booking.metadata?.[field]:field==='fareCents'?Math.round(Number(booking.pricing?.estimate??0)*100):field==='paymentMethod'?booking.metadata?.paymentPreference:booking[field];
 const value=prompt(field==='scheduledFor'?'Scheduled time (ISO with timezone, or blank for ASAP):':field==='stops'?'Stops separated by semicolons:':'Correct '+field+':',String(current??''));if(value===null)return;
 let changed=value.trim();if(field==='stops')changed=changed?changed.split(';').map(s=>s.trim()):[];if(['passengers','luggageCount','fareCents'].includes(field))changed=Number(changed);if(field==='fareCents'&&!confirm('Set corrected fare to '+changed+' cents? No payment will be recorded or charged.'))return;if(field==='paymentMethod'&&!confirm('Correct expected payment method to '+changed+'? No payment will be recorded or charged.'))return;if(field==='scheduledFor'){if(changed&&!Number.isFinite(Date.parse(changed))){toast('Invalid scheduled time');return}changed=changed?new Date(changed).toISOString():null}
 button.disabled=true;try{
 const p='/secure-admin/standard-bookings',opts={credentials:'same-origin',cache:'no-store',redirect:'error'};
 const read=await fetch(p+'?id='+encodeURIComponent(id),opts);if(!read.ok)throw Error();const row=await read.json();if(row.booking?.id!==id||row.booking.updatedAt!==booking.updatedAt||!Number.isSafeInteger(row.revision)){toast('Ride changed. Refresh and try again.');return}
 if(field==='fareCents'&&row.booking.venueBilling){
  const venue=row.booking.venueBilling;const phone=prompt('Verified authorized venue requester phone for this corrected fare (include area code):');if(phone===null)return;
  let digits=phone.replace(/[^0-9]/g,'');if(digits.length===10)digits='1'+digits;
  if(digits.length!==11||digits[0]!=='1'||!Number.isSafeInteger(changed)||changed<=0){toast('Invalid requester or fare');return;}
  if(!confirm('I verified that this authorized requester approved the revised fare. Correct only the unbilled venue amount; do not change any issued invoice or recorded payment?'))return;
  const above=confirm('If this fare exceeds the configured venue threshold, has the requester explicitly approved the exception?');
  const r=await fetch(p+'?id='+encodeURIComponent(id),{...opts,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:row.booking.status,expectedRevision:row.revision,commandId:crypto.randomUUID(),correctFare:true,sponsor:{accountId:venue.accountId,manualRequesterPhone:'+'+digits,requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:changed,...(above?{aboveThresholdApproved:true}:{})}})});
  if(!r.ok){toast('Venue fare not changed. Verify requester, approval, or invoice reconciliation.');return;}toast('Venue fare correction saved');await loadBookings();return;
 }
 const body={id,expectedRevision:row.revision,commandId:crypto.randomUUID(),patch:{[field]:changed},estimateCents:null};
 const send=()=>fetch(p+'/edit',{...opts,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 let r=await send(),b=await r.json();if(r.status===409&&b.status==='quote_changed'&&Number.isSafeInteger(b.estimateCents)){if(!confirm('Revised estimate $'+(b.estimateCents/100).toFixed(2)+'. Confirm this correction?'))return;body.estimateCents=b.estimateCents;r=await send();b=await r.json()}
 if(!r.ok||b.status!=='updated'){toast('Correction not applied; refresh or review dispatch safeguards.');return}toast('Ride correction saved');await loadBookings();
 }catch{toast('Correction not verified. Refresh before retrying.')}finally{button.disabled=false}
}`;
// Protected Command Center release. Never attach this route until the manual
// and fallback driver flows have passed their own production acceptance.
export function productionDriverPageReady(e){
 return e?.EXCURSION_ENVIRONMENT==='production'&&['EXCURSION_ADMIN_ENABLED','EXCURSION_SHARED_DISPATCH_READY','EXCURSION_STANDARD_BOOKINGS_READY','EXCURSION_LEGACY_BOOKINGS_FENCED','EXCURSION_STANDARD_DRIVER_READY','EXCURSION_STANDARD_MANUAL_READY','EXCURSION_STANDARD_FALLBACK_READY','EXCURSION_STANDARD_SETTLEMENT_ENABLED','EXCURSION_STANDARD_SETTLEMENT_READY','EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED','EXCURSION_LIVE_PAYMENT_ENABLED','EXCURSION_LIVE_PAYMENTS_READY','EXCURSION_TRANSACTIONAL_PROFILE_READY','EXCURSION_LEGACY_PROFILE_FENCED','EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED','EXCURSION_REVIEWED_IDENTITY_READY','EXCURSION_QUO_INBOUND_ENABLED'].every(k=>e[k]==='true');
}
const pages=new Map([['/secure-admin/command-center','/command-center.html'],['/secure-admin/driver','/admin-driver.html']]);
const hidden=()=>new Response('Not found',{status:404,headers:{'Cache-Control':'no-store, private'}});
export function createDriverPageRelease({origin,loadPage,authenticate}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof loadPage!=='function'||typeof authenticate!=='function')throw Error('Trusted driver page required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!productionDriverPageReady(env)||u.origin!==origin||!pages.has(u.pathname)||req.method!=='GET')return hidden();
  try{
   const actor=await authenticate(req,env);if(actor?.role!=='owner'||!actor.id)return hidden();
   if(u.search){if(u.searchParams.size!==1||u.searchParams.get('utm_source')!=='chatgpt.com')return hidden();return new Response(null,{status:303,headers:{Location:u.pathname,'Cache-Control':'no-store, private'}})}
   const res=await loadPage(pages.get(u.pathname));if(!res?.ok||!res.headers.get('Content-Type')?.includes('text/html'))throw Error();
   const html=await res.text(),head=/<head(?:\s[^>]*)?>/i.exec(html);
   if(!head||!html.includes('window.__brcSecureDriverRelease===true')||html.includes('window.__brcSecureDriverRelease = true;'))throw Error('Verified Command Center source required');
   const marker='<script>window.__brcSecureDriverRelease = true;</script>';let next=html.slice(0,head.index+head[0].length)+marker+'<style>.brc-push-status{font-weight:650}.brc-push-status.brc-push-available{color:#75e6a0}.brc-push-status.brc-push-unavailable{color:#ffd078}.brc-push-status.brc-push-unknown{color:#bbb}</style>'+html.slice(head.index+head[0].length);
   // Dispatch integration is presentation-only; standard and excursion commands remain isolated.
   if(u.pathname==='/secure-admin/command-center'){
    next=next.replace(marker,marker+'<script>window.__brcUnifiedDispatchRelease = true;</script>');
    next=next.replace('<div class="dispatch-head">','<div class="dispatch-head"><button class="btn small" type="button" data-open="manual">➕ Manual Ride</button>');
    next=next.replace('<article class="ride-card ${b.status', '<article data-brc-start="${Date.parse(b.scheduledFor||b.createdAt)||0}" data-brc-standard-status="${esc(b.status)}" data-brc-payment-review="${b.historyPaymentReview===false?"false":"true"}" class="ride-card ${b.status');
    next=next.replace("let rides=state.scope==='all'?state.bookings:state.bookings.filter(b=>['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP'].includes(b.status));","let rides=state.bookings;");
    next=next.replace(".list(state.scope);if(data===null)",".list('all');if(data===null)");
    next=next.replace('<div class="ride-top"><span class="ride-name">','<p class="brc-ride-kind">${b.metadata?.venueSponsorshipRequired===true?"VENUE-SPONSORED RIDE":"REGULAR RIDE"}</p><div class="ride-top"><span class="ride-name">');
    next=next.replace("$('dispatchRefreshBtn').onclick=loadBookings;", "$('dispatchRefreshBtn').onclick=async()=>{await loadBookings();await window.__brcRefreshExcursions?.()};");
    next=next.replace('</select>${secureDriverRelease&&b.status', '</select>${secureDriverRelease?`<button type="button" class="btn small" data-ride-edit="${esc(b.id)}">Edit details</button>`:""}${secureDriverRelease&&b.status');
    next=next.replace("$('dispatchList').onclick=async e=>{const b=e.target.closest('[data-ride-payment]');", "$('dispatchList').onclick=async e=>{const edit=e.target.closest('[data-ride-edit]');if(edit&&secureDriverRelease){await ownerPatchRide(edit);return}const b=e.target.closest('[data-ride-payment]');");
    next=next.replace('function renderDispatch(){',()=>ownerEditScript+'\nfunction renderDispatch(){');
    next=next.replace("<div class=\"ride-meta\">📍","<div class=\"ride-meta\">${b.pushStatus?`<span class=\"brc-push-status brc-push-${b.pushStatus==='available'?'available':b.pushStatus==='unavailable'?'unavailable':'unknown'}\">${b.pushStatus==='available'?'Push enabled':b.pushStatus==='unavailable'?'Text rider manually':'Push status unknown'}</span><br>`:\"\"}📍");
    next=next.replace("renderDispatch();renderRideGlance()", "renderDispatch();renderRideGlance();window.__brcPlaceExcursions?.()");
    next=next.replace("renderDispatch();\n", "renderDispatch();window.__brcPlaceExcursions?.();\n");
   }else{
    next=next.replace('<div class="card" data-id="${id}" data-action="cardTap">','<div class="card" data-brc-start="${Date.parse(b.scheduledFor||b.createdAt)||0}" data-id="${id}" data-action="cardTap">');
    next=next.replace('  rescheduleGpsForRideStatus();\n}\nasync function fetchBookings','  window.__brcPlaceExcursions?.();\n  rescheduleGpsForRideStatus();\n}\nasync function fetchBookings');
    next=next.replace("${partySize?`<div class=\"loc-line\">","${b.pushStatus?`<div class=\"loc-line brc-push-status brc-push-${b.pushStatus==='available'?'available':b.pushStatus==='unavailable'?'unavailable':'unknown'}\">${b.pushStatus==='available'?'Push enabled':b.pushStatus==='unavailable'?'Text rider manually':'Push status unknown'}</div>`:\"\"}${partySize?`<div class=\"loc-line\">");
    next=next.replace('<h3>Standard rides</h3>','');
   }
   if(sharedLedgerOwnerAuthorized(env,actor)){
    next=next.replace(marker,marker+'<script>window.__brcSharedPaymentRelease = true;</script>');
    next=next.replace('secureDriverRelease&&b.status==="COMPLETED"?`<button type="button" class="chip" data-action="reviewPayment"','secureDriverRelease&&["ACCEPTED","ENROUTE","ARRIVED","PICKED_UP","COMPLETED","CANCELLED"].includes(b.status)?`<button type="button" class="chip" data-action="reviewPayment"');
    next=next.replace("secureDriverRelease&&b.status==='COMPLETED'?`<button type=\"button\" class=\"btn small\" data-ride-payment", "secureDriverRelease&&['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED'].includes(b.status)?`<button type=\"button\" class=\"btn small\" data-ride-payment");
   }
   if(u.pathname==='/secure-admin/driver'&&sharedLedgerOwnerAuthorized(env,actor)&&/<\/body>/i.test(next)){
    const feature='<script type="module">import {createFinanceLoader} from "/excursions/admin-finance-host.mjs";import {mountAdminFinancePanel} from "/excursions/admin-finance-panel.mjs";const anchor=document.getElementById("debugLog");if(anchor){const details=document.createElement("details");details.className="admin-only";const heading=document.createElement("summary");heading.textContent="Financial reconciliation";const panel=document.createElement("section");details.append(heading,panel);anchor.before(details);details.addEventListener("toggle",()=>{if(details.open&&!panel.childElementCount)mountAdminFinancePanel(panel,{loadPage:createFinanceLoader()})})}</script>';
    next=next.replace(/<\/body>/i,feature+'</body>');
   }
   // Mount the already tested manual excursion client only on enabled, protected owner pages.
   if(manualExcursionActorAuthorized(actor,env)&&/<\/body>/i.test(next)){
    try{
     const venues=JSON.stringify(reviewedExcursionVenues(env.EXCURSION_REVIEWED_VENUES)).replace(/</g,'\\u003c');
     const refresh=u.pathname==='/secure-admin/driver'?'window.refreshDispatchNow?.({force:true})':'window.loadBookings?.()';
     // Mark the secure draft, never the legacy write path. Only expose the option if the expected draft exists.
     let sponsorship=false;
     if(venueOwnerEnabled(env)){
      const original=next;
      next=next.replace(/(function secureManual(?:Fallback)?Draft\(\)\{[\s\S]*?return \{[^\n]+)(\};)/,(_m,draft,end)=>draft+',...(document.getElementById("brcManualRideType")?.value==="venue-sponsored"?{venueSponsorshipRequired:true}:{})'+end);
      sponsorship=next!==original;
     }
     const feature='<script type="module">import {mountPermanentManualExcursion} from "/excursions/permanent-manual-excursion.mjs";const mounted=mountPermanentManualExcursion({venues:'+venues+',onCreated:()=>{'+refresh+'}});'+(sponsorship?"const selector=mounted?.selector;if(selector){selector.id=\"brcManualRideType\";for(const option of Array.from(selector.options))if(option.value===\"sponsored\")option.remove();const option=document.createElement(\"option\");option.value=\"venue-sponsored\";option.textContent=\"Venue-sponsored ride\";selector.append(option);const note=document.createElement(\"p\");note.className=\"span2\";note.textContent=\"Create a pending ride, then in Command Center → Venue billing choose the venue and authorized requester and confirm the fare. Do not accept as passenger-paid.\";note.hidden=true;selector.parentElement.after(note);selector.addEventListener(\"change\",()=>{const selected=selector.value===\"venue-sponsored\";note.hidden=!selected;if(selected){const create=document.getElementById(\"createRideBtn\")||document.getElementById(\"btnCreateManualRide\");if(create)create.textContent=\"Create pending sponsored ride\";}});}":'')+'</script>';
     next=next.replace(/<\/body>/i,feature+'</body>');
    }catch{/* Existing standard console remains available if the manual catalog is not ready. */}
   }
   if(u.pathname==='/secure-admin/command-center'){
    try{const flags=await env.PRIVATE_ROUTING.sonaUiFlags();if(flags?.enabled===true)next=enhanceSonaCommandCenter(next,{reservations:flags.reservations===true})}catch{/* Preserve existing owner page if optional Sona enhancement unavailable. */}
   }
   if(u.pathname==='/secure-admin/command-center'){next=enhanceOwnerLed(next);next=enhanceCommandCenterRefresh(next);}
   if(u.pathname==='/secure-admin/command-center'&&venueManagerEnabled(env))next=next.replace(/<\/body>/i,()=>'<section style="margin:12px;padding:12px;border:1px solid #555;border-radius:8px"><a href="'+venueManagerPath+'" style="color:inherit;font-weight:600">Venue accounts</a></section></body>');
   if(u.pathname==='/secure-admin/command-center'&&venueOwnerEnabled(env))next=next.replace(/<\/body>/i,()=>venueOwnerPanelScript()+'</body>');
   const h=new Headers(res.headers);for(const k of ['Content-Length','Content-Encoding','Age','ETag','Last-Modified'])h.delete(k);h.set('Cache-Control','no-store, private');h.set('X-Content-Type-Options','nosniff');
   return new Response(next,{headers:h});
  }catch{return new Response('Secure dispatch unavailable. Do not use a legacy write route.',{status:503,headers:{'Cache-Control':'no-store, private'}})}
 };
}



