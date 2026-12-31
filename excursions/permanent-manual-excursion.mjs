import {createManualExcursionClient} from './manual-excursion-client.mjs';

// Extend the existing manual ride form; standard ride handlers remain untouched.
export function manualExcursionDraft({phone,pickup,dropoff,stops,time,passengers,eventName,eventAddress,duration,venueId}){
 return {phone:phone.replace(/\D/g,'').replace(/^1(?=\d{10}$)/,''),pickup:pickup.trim(),dropoff:dropoff.trim(),stops:stops.map(s=>s.trim()).filter(Boolean),pickupMs:new Date(time).getTime(),passengers:Number(passengers),eventName:eventName.trim(),eventAddress:eventAddress.trim(),durationMinutes:Number(duration),venueId};
}
export function mountPermanentManualExcursion({doc=document,venues=[],client=createManualExcursionClient({recoveryStore:globalThis.sessionStorage}),onCreated=()=>{}}={}){
 const by=id=>doc.getElementById(id),fallback=!!by('btnCreateManualRide');
 const create=by(fallback?'btnCreateManualRide':'createRideBtn'),estimate=by(fallback?'btnEstimateManual':'estimateBtn'),phone=by(fallback?'manualRiderPhone':'manualPhone'),time=by('manualTime'),pickup=by('manualPickup'),dropoff=by('manualDropoff'),party=by(fallback?'manualPassengers':'manualParty');
 if(![create,estimate,phone,time,pickup,dropoff,party].every(Boolean))return;
 const make=(tag,txt)=>{const el=doc.createElement(tag);if(txt)el.textContent=txt;return el};
 const field=(label,el)=>{const l=make('label',label+' ');l.style.display='block';el.classList.add('field');l.append(el);return l};
 const selector=make('select');for(const [value,label] of [['standard','Standard ride'],['excursion','Hourly private excursion'],['sponsored','Venue-sponsored ride']]){const o=make('option',label);o.value=value;selector.append(o)}
 const type=field('Ride type',selector),panel=make('div');type.classList.add('span2');panel.classList.add('span2');type.style.margin='8px 0';panel.hidden=true;panel.style.margin='8px 0';
 const eventName=make('input'),eventAddress=make('input'),duration=make('select'),venue=make('select'),consent=make('select'),status=make('div');
 eventName.maxLength=120;eventAddress.maxLength=200;
 for(let n=60;n<=1440;n+=15){const o=make('option',n+' minutes');o.value=String(n);duration.append(o)}
 for(const v of [{id:'custom',label:'Custom destination'},...venues]){const o=make('option',v.label);o.value=v.id;venue.append(o)}
 for(const [value,label] of [['','Customer consent not recorded'],['verbal','Verbal consent'],['written','Written consent'],['in_person','In-person consent']]){const o=make('option',label);o.value=value;consent.append(o)}
 status.setAttribute('role','status');
 panel.append(field('Event name',eventName),field('Event address',eventAddress),field('Destination',venue),field('Reserved duration',duration),field('Consent after estimate review',consent),status);
 const anchor=fallback?phone.parentElement:phone;anchor.before(type,panel);
 const container=phone.closest(fallback?'section':'.form-grid');
 const standardSummary=by(fallback?'manualEstimateBox':'manualEstimate');
 const standardOnly=[by(fallback?'manualAirportToggle':'manualAirport'),by('manualGateCode'),by('manualLuggageCount'),by('manualNotes')].filter(Boolean);
 const clear=by('btnClearManualRide');let busy=false,locked=[];
 const inExcursion=()=>selector.value==='excursion';
 const stopFields=()=>fallback?Array.from(by('manualStopsWrap')?.querySelectorAll('input')??[]):['manualStop1','manualStop2','manualStop3'].map(by).filter(Boolean);
 const draft=()=>manualExcursionDraft({phone:phone.value,pickup:pickup.value,dropoff:dropoff.value,stops:stopFields().map(x=>x.value),time:time.value,passengers:party.value,eventName:eventName.value,eventAddress:eventAddress.value,duration:duration.value,venueId:venue.value});
 const dollars=c=>'$'+(c/100).toFixed(2);
 function show(){const v=client.view();status.textContent=v.completed?'Excursion requested for review. No payment taken.':v.needsRecovery?'Creation unconfirmed. Tap Retry to resolve the same request.':v.estimate?'Estimated '+dollars(v.estimate.estimatedTotalCents)+' · Reservation '+dollars(v.estimate.reservationCents)+' · Remaining '+dollars(v.estimate.estimatedAfterReservationCents):'Enter a future pickup time and excursion details, then estimate.';create.textContent=v.needsRecovery?'Retry same request':'Create excursion';}
 const originalCreate=create.textContent,originalEstimate=estimate.textContent;
 const sponsored=make('div'),sponsorStatus=make('p','Venue sponsorship is unavailable until an approved venue is active.');
 sponsored.classList.add('span2');sponsored.hidden=true;sponsorStatus.setAttribute('role','status');sponsored.append(sponsorStatus);anchor.before(sponsored);
 const sponsorVenue=make('select'),sponsorRep=make('select');
 sponsored.prepend(field('Venue account',sponsorVenue),field('Authorized requester',sponsorRep));
 let eligible=[],generation=0;
 const option=(select,value,label)=>{const o=make('option',label);o.value=value;select.append(o)};
 function selectRequester(){sponsorRep.replaceChildren();option(sponsorRep,'','Select authorized requester');for(const rep of eligible.find(a=>a.id===sponsorVenue.value)?.representatives??[])option(sponsorRep,rep.phone,rep.name)}
 sponsorVenue.addEventListener('change',selectRequester);
 selector.addEventListener('change',async()=>{
  sponsored.hidden=selector.value!=='sponsored';const current=++generation;
  if(sponsored.hidden)return;
  eligible=[];sponsorVenue.replaceChildren();option(sponsorVenue,'','Loading approved venues');selectRequester();
  try{
   const response=await fetch('/secure-admin/standard-bookings/venue-accounts',{credentials:'same-origin',cache:'no-store'});
   if(!response.ok)throw Error();const data=await response.json();
   if(current!==generation)return;
   eligible=data.status==='ok'&&data.globalActivationReady===true?data.accounts.filter(a=>a.status==='active'&&a.requestersConfirmed===true&&a.termsConfirmed===true):[];
   sponsorVenue.replaceChildren();option(sponsorVenue,'',eligible.length?'Select venue':'No active venues');
   for(const a of eligible)option(sponsorVenue,a.id,a.name);
   sponsorStatus.textContent=eligible.length?'Select the venue and authorized requester. Sponsored creation remains disabled pending integrated confirmation.':'No approved venue is active. Sponsored ride creation is unavailable.';
  }catch{if(current===generation){sponsorVenue.replaceChildren();option(sponsorVenue,'','Venue registry unavailable');sponsorStatus.textContent='Unable to verify venue authorization. Sponsored creation unavailable.'}}
 });
 for(const button of [estimate,create])button.addEventListener('click',e=>{
  if(selector.value!=='sponsored')return;
  e.preventDefault();e.stopImmediatePropagation();
  sponsorStatus.textContent='Sponsored ride entry is not yet enabled. Do not create a passenger-paid ride for venue billing.';
 },true);

 function freeze(on){if(on){locked=Array.from(container.querySelectorAll('input,select,textarea,button')).filter(e=>!e.disabled);locked.forEach(e=>e.disabled=true)}else{locked.forEach(e=>e.disabled=false);locked=[];if(client.view().needsRecovery){for(const e of container.querySelectorAll('input,select,textarea,button'))if(e!==create){e.disabled=true;locked.push(e)}create.disabled=false}}}
 function invalidate(e){if(!inExcursion()||busy||e.target===consent||e.target===selector)return;try{client.setDraft(draft());consent.value='';show()}catch{status.textContent='Resolve the pending request before editing.'}}
 selector.addEventListener('change',()=>{panel.hidden=!inExcursion();if(standardSummary)standardSummary.hidden=inExcursion();standardOnly.forEach(e=>e.disabled=inExcursion());create.textContent=inExcursion()?'Create excursion':originalCreate;estimate.textContent=inExcursion()?'Estimate excursion':originalEstimate;if(inExcursion()){try{client.reset();consent.value='';show()}catch{selector.value='excursion'}}});
 venue.addEventListener('change',()=>{const v=venues.find(v=>v.id===venue.value);if(v)eventName.value=v.label});
 container.addEventListener('input',invalidate);container.addEventListener('change',invalidate);
 for(const [button,action] of [[estimate,'quote'],[create,'create']])button.addEventListener('click',async e=>{
  if(!inExcursion())return;e.preventDefault();e.stopImmediatePropagation();if(busy)return;
  busy=true;const recovery=client.view().needsRecovery;
  if(!recovery)freeze(true);else create.disabled=true;
  try{
   if(recovery){const r=await client.retry();show();if(r.status==='requested')onCreated(r);else if(r.status==='closed_uncreated')status.textContent='Previous request was not created. Enter trip details to start again.';return}
   const d=draft();if(!d.pickup||!d.dropoff||!d.eventName||!Number.isSafeInteger(d.pickupMs)||d.pickupMs<=Date.now()||d.passengers<1||d.passengers>4)throw Error('Enter pickup, event, drop-off, future time and up to four passengers.');
   client.setDraft(d);
   if(action==='quote'){consent.value='';await client.refreshQuote();}
   else{if(!/^\d{10}$/.test(d.phone)||!consent.value)throw Error('Rider phone and reviewed customer consent required.');client.acceptConsent(consent.value);const r=await client.submit();if(r.status==='requested')onCreated(r);if(r.status==='quote_changed')consent.value='';if(r.status==='identity_review_required'){consent.value='';status.textContent='Rider identity review required.';return}}
   show();
  }catch(err){if(client.view().needsRecovery)show();else status.textContent=err?.message||'Excursion unavailable.'}
  finally{busy=false;freeze(false)}
 },true);
 if(clear)clear.addEventListener('click',e=>{if(!inExcursion())return;if(client.view().needsRecovery||busy){e.preventDefault();e.stopImmediatePropagation();return}client.reset();eventName.value=eventAddress.value=consent.value='';venue.value='custom';duration.value='60';show()},true);
 // Recover the opaque attempt ID retained across same-tab reload/navigation.
 if(client.view().needsRecovery){selector.value='excursion';panel.hidden=false;if(standardSummary)standardSummary.hidden=true;estimate.textContent='Estimate excursion';freeze(false);show()}
 return {selector,panel};
}
