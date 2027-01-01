// Shared permanent-app mount. No network call until explicitly mounted;
// a disabled/unavailable server route leaves the existing screen unchanged.
import {renderExcursionCard} from './command-center-card.mjs';
import {riderTerms} from './rider-request.mjs';
import {POLICY} from './domain.mjs';
import {appendAlternatePaymentChoices,appendApprovedAlternatePayment,verifyOnCheckoutReturn} from './rider-payment-options.mjs';

// Reuse the public browser key already used by the
// standard ride-request page. This is NOT the private server routing key.
const mapsBrowserKey="AIzaSyCMM0dxLNM7XQI5G3OBSnINeO5hcS3Ks5I";
const placesLoads=new WeakMap();
function loadExcursionPlaces(doc){
 const win=doc?.defaultView;if(!win||!doc.head)return Promise.reject(Error('Maps unavailable'));
 if(win.google?.maps?.places?.Autocomplete)return Promise.resolve(win.google.maps);
 if(placesLoads.has(doc))return placesLoads.get(doc);
 const promise=new Promise((resolve,reject)=>{
  const callback='__brcExcursionPlacesReady',script=doc.createElement('script');let timer;
  const finish=(ok)=>{win.clearTimeout(timer);script.onerror=null;if(ok&&win.google?.maps?.places?.Autocomplete)resolve(win.google.maps);else reject(Error('Maps unavailable'))};
  if(typeof win.google?.maps?.importLibrary==='function'){win.google.maps.importLibrary('places').then(()=>finish(true),()=>finish(false));return}
  win[callback]=()=>{finish(true);delete win[callback]};
  script.async=true;script.src='https://maps.googleapis.com/maps/api/js?key='+encodeURIComponent(mapsBrowserKey)+'&libraries=places&loading=async&callback='+callback;
  script.onerror=()=>{finish(false);delete win[callback]};timer=win.setTimeout(()=>finish(false),15000);doc.head.append(script);
 });
 placesLoads.set(doc,promise);return promise;
}
export function attachExcursionAddressAutocomplete(input,{loadPlaces=loadExcursionPlaces,onSelection=()=>{}}={}){
 let attached=false,loading=false;
 input.addEventListener('keydown',e=>{if(e.key==='Enter')e.preventDefault()});
 input.addEventListener('focus',async()=>{if(attached||loading||input.disabled)return;loading=true;
  try{const maps=await loadPlaces(input.ownerDocument);
   const autocomplete=new maps.places.Autocomplete(input,{bounds:new maps.LatLngBounds({lat:34.9,lng:-98.2},{lat:36,lng:-96}),strictBounds:false,componentRestrictions:{country:'us'},fields:['formatted_address','place_id']});
   autocomplete.addListener('place_changed',()=>{const place=autocomplete.getPlace();const address=place?.formatted_address?.trim();if(input.disabled||!place?.place_id||!address||address.length>300)return;input.value=address;onSelection(address)});
   attached=true;
  }catch{/* Manual address input remains available. */}finally{loading=false}
 });
}

const riderStyles=`
.brc-rider-excursions{color:inherit;min-width:0;margin:14px 0}
.brc-rider-excursions [hidden]{display:none!important}
.brc-rider-excursions .brc-excursion-entry,.brc-rider-excursions form{box-sizing:border-box;width:100%;background:#171717;color:#fff;border:1px solid #454545;border-radius:14px;padding:16px}
.brc-rider-excursions .brc-excursion-entry{display:flex;flex-direction:column;align-items:flex-start;gap:5px;text-align:left;cursor:pointer;font:inherit;min-height:64px}
.brc-rider-excursions .brc-excursion-entry strong{font-size:1.08rem}
.brc-rider-excursions .brc-excursion-entry span,.brc-rider-excursions .brc-excursion-note{color:#ccc;font-size:.875rem;line-height:1.5}
.brc-rider-excursions form{display:grid;gap:14px;margin:10px 0}
.brc-rider-excursions h3,.brc-rider-excursions p{margin:0}
.brc-rider-excursions form label{display:grid;gap:6px;font-size:.94rem;font-weight:600;text-align:left}
.brc-rider-excursions form input:not([type=checkbox]),.brc-rider-excursions form select,.brc-rider-excursions form textarea{box-sizing:border-box;width:100%;min-width:0;min-height:46px;padding:10px 12px;border:1px solid #666;border-radius:8px;background:#0c0c0c;color:#fff;font:inherit;font-size:16px;color-scheme:dark}
.brc-rider-excursions form input[type=checkbox]{width:20px;height:20px;margin:0;accent-color:#c60000;flex:none}
.brc-rider-excursions form .brc-excursion-consent{display:flex;align-items:flex-start;gap:10px;font-weight:400;line-height:1.5}
.brc-rider-excursions form button{box-sizing:border-box;min-height:46px;width:100%;border:1px solid #d33;background:#b80000;color:#fff;border-radius:9px;padding:10px 14px;font:inherit;font-weight:700;cursor:pointer}
.brc-rider-excursions form button:disabled{opacity:.5;cursor:default}
.brc-rider-excursions form :focus-visible,.brc-rider-excursions .brc-excursion-entry:focus-visible{outline:2px solid #fff;outline-offset:3px}
.brc-rider-excursions form details{border:1px solid #454545;border-radius:9px;padding:12px;text-align:left}
.brc-rider-excursions form details summary{cursor:pointer;font-weight:600}
.brc-rider-excursions form details li{margin:8px 0;line-height:1.5}
.brc-rider-excursions .brc-excursion-fare{display:grid;gap:8px;padding:12px;border-radius:9px;background:#262626;border:1px solid #444}
.brc-rider-excursions .brc-excursion-fare div{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.brc-rider-excursions .brc-excursion-fare strong{white-space:nowrap}
.brc-rider-excursions .brc-excursion-booking{border:1px solid #454545;border-radius:12px;padding:14px;margin:10px 0;display:grid;gap:10px}
.brc-rider-excursions .brc-excursion-booking h3{font-size:1.1rem;overflow-wrap:anywhere}
.brc-rider-excursions .brc-rider-state{justify-self:start;border:1px solid #555;background:#202020;border-radius:7px;padding:5px 9px;font-weight:650;font-size:.85rem}
.brc-rider-excursions .brc-rider-state.brc-awaiting-payment{color:#ffd078;border-color:#665022}
.brc-rider-excursions .brc-excursion-booking button,.brc-rider-excursions .brc-excursion-booking a{box-sizing:border-box;display:block;width:100%;min-height:44px;padding:11px 12px;border:1px solid #555;border-radius:9px;background:#202020;color:#fff;text-align:center;text-decoration:none;font:inherit;font-weight:650;overflow-wrap:anywhere}
.brc-rider-excursions .brc-excursion-booking .brc-rider-pay{background:#b80000;border-color:#d33}
.brc-rider-excursions .brc-excursion-booking button:disabled{opacity:.5}
.brc-rider-excursions .brc-rider-payment-alternates{display:grid;border:1px solid #444;border-radius:9px;padding:12px;text-align:left}
.brc-rider-excursions .brc-rider-payment-alternates p{margin:10px 0;line-height:1.45;color:#ccc}
.brc-rider-excursions .brc-rider-payment-alternates a{margin-top:8px}
.brc-rider-excursions .brc-excursion-booking details summary{cursor:pointer;color:#eee}
.brc-rider-excursions .brc-excursion-refresh{background:none;border:0;color:inherit;text-decoration:underline;padding:10px;font:inherit;cursor:pointer}
`;
const formatDuration=m=>Math.floor(m/60)+' hr'+(m%60?' '+m%60+' min':'');
function renderRequest(container,{fetcher,refresh,venues,serverNowMs,placesLoader}){
 const doc=container.ownerDocument,form=doc.createElement('form');
 const intro=doc.createElement('p');intro.className='brc-excursion-note';intro.textContent='$60/hr per vehicle · Up to 4 riders · Dedicated service, including waiting and stops';form.append(intro);
 const fields={},wrappers={};
 function field(key,label,type='text'){
  const wrapper=doc.createElement('label'),input=doc.createElement('input');wrapper.textContent=label;input.type=type;input.required=true;input.name=key;wrapper.append(input);form.append(wrapper);fields[key]=input;wrappers[key]=wrapper;return input;
 }
 field('pickupMs','Pickup date and time','datetime-local');
 const pickup=field('pickup','Pickup address');pickup.maxLength=300;pickup.autocomplete='street-address';
 const description=field('description','Event or outing name');description.maxLength=100;description.placeholder='Date night, concert, casino, sightseeing, etc.';
 const venueList=Array.isArray(venues)?venues:[];
 const availableAt=(v,ms)=>!v.availabilityWindow||(Number.isSafeInteger(ms)&&ms>=v.availabilityWindow.fromMs&&ms<v.availabilityWindow.toMs);
 const seasonal=doc.createElement('details'),seasonalTitle=doc.createElement('summary'),label=doc.createElement('label'),select=doc.createElement('select');seasonalTitle.textContent='Seasonal destination suggestions';seasonal.append(seasonalTitle);label.textContent='Choose a destination';select.name='venueId';select.required=true;
 for(const v of [{id:'custom',label:'Choose my own destination'},...venueList.filter(v=>availableAt(v,serverNowMs))]){const option=doc.createElement('option');option.value=v.id;option.textContent=v.label;select.append(option)}
 select.value='custom';label.append(select);seasonal.append(label);seasonal.hidden=select.options.length<2;form.append(seasonal);fields.venueId=select;
 const tourLabel=doc.createElement('label'),tour=doc.createElement('select');tourLabel.textContent='Outing type';tour.name='tourType';for(const [value,label] of [['private','Specific destination'],['neighborhood','Scenic driving tour']]){const option=doc.createElement('option');option.value=value;option.textContent=label;tour.append(option)}tour.value='private';tourLabel.append(tour);form.append(tourLabel);fields.tourType=tour;
 const area=field('tourArea','Tour area or neighborhood');area.required=false;area.maxLength=100;area.disabled=true;wrappers.tourArea.hidden=true;area.placeholder='e.g. Norman neighborhoods';
 const eventAddress=field('eventAddress','Event address (if applicable)');eventAddress.required=false;eventAddress.maxLength=300;eventAddress.placeholder='Address or place name';
 const venueAddresses={'yukon-christmas-in-the-park':'2200 S Holly Ave, Yukon, OK','downs-family-farm':'2900 72nd Ave SE, Norman, OK'};
 const routeStops=[],stopLabels=[];for(let n=1;n<=2;n++){const label=doc.createElement('label'),input=doc.createElement('input');input.type='text';input.name='routeStop'+n;input.maxLength=300;input.autocomplete='off';input.placeholder='Address or place name';label.textContent='Additional stop '+n;label.hidden=true;label.append(input);form.append(label);routeStops.push(input);stopLabels.push(label)}
 const addStop=doc.createElement('button');addStop.type='button';addStop.className='brc-excursion-refresh';addStop.textContent='Add a stop';let visibleStops=0;addStop.addEventListener('click',()=>{if(visibleStops<2){stopLabels[visibleStops++].hidden=false;addStop.hidden=visibleStops===2}});form.append(addStop);
 const sameLabel=doc.createElement('label'),same=doc.createElement('input');same.type='checkbox';same.name='returnToPickup';same.checked=true;sameLabel.className='brc-excursion-consent';sameLabel.append(same,doc.createTextNode(' Return to pickup address'));form.append(sameLabel);
 const dropoff=field('dropoff','Final drop-off address');dropoff.maxLength=300;dropoff.required=false;dropoff.disabled=true;wrappers.dropoff.hidden=true;
 const finalDropoff=()=>same.checked?pickup.value.trim():dropoff.value.trim();
 const passengerLabel=doc.createElement('label'),passengers=doc.createElement('select');passengerLabel.textContent='Passengers';passengers.name='passengers';for(let i=1;i<=4;i++){const option=doc.createElement('option');option.value=String(i);option.textContent=String(i);passengers.append(option)}passengers.value='1';passengerLabel.append(passengers);form.append(passengerLabel);fields.passengers=passengers;
 const durationLabel=doc.createElement('label'),duration=doc.createElement('select');durationLabel.textContent='Requested duration';duration.name='durationMinutes';
 for(let n=60;n<=1440;n+=15){const option=doc.createElement('option');option.value=String(n);option.textContent=formatDuration(n);duration.append(option)}
 duration.value='120';durationLabel.append(duration);form.append(durationLabel);fields.durationMinutes=duration;
 const durationNote=doc.createElement('p');durationNote.className='brc-excursion-note';durationNote.textContent='1-hour minimum. Include travel and stops.';form.append(durationNote);
 const helper=doc.createElement('details'),helperTitle=doc.createElement('summary');helperTitle.textContent='Help me choose a duration';helper.append(helperTitle);
 const helperNote=doc.createElement('p');helperNote.className='brc-excursion-note';helperNote.textContent='Uses the addresses above. Add activity and waiting time; traffic and queues are not included.';helper.append(helperNote);
 const routeButton=doc.createElement('button');routeButton.type='button';routeButton.textContent='Estimate driving time';helper.append(routeButton);
 function helperField(labelText){const l=doc.createElement('label'),i=doc.createElement('input');l.textContent=labelText;i.type='number';i.min='0';i.max='1440';i.step='1';i.placeholder='Minutes';l.append(i);helper.append(l);return i}
 const drive=helperField('Total driving time (minutes)'),activity=helperField('Activity and waiting time (minutes)');
 const apply=doc.createElement('button');apply.type='button';apply.textContent='Use suggested duration';helper.append(apply);form.append(helper);
 const helperStatus=doc.createElement('p');helperStatus.setAttribute('role','status');helperStatus.className='brc-excursion-note';helper.append(helperStatus);
 let routeBusy=false,routeDerived=false,routeSequence=0;
 const routeInput=()=>({pickup:pickup.value.trim(),dropoff:finalDropoff(),stops:[eventAddress,...routeStops].map(s=>s.value.trim()).filter(Boolean)});
 function invalidateDrive(){routeSequence++;if(routeDerived){drive.value='';routeDerived=false;helperStatus.textContent='Route changed. Estimate driving time again or enter it yourself.'}}
 for(const field of [pickup,dropoff,eventAddress,...routeStops]){field.addEventListener('input',invalidateDrive);attachExcursionAddressAutocomplete(field,{loadPlaces:placesLoader,onSelection:()=>{invalidateDrive();reset()}})}
 drive.addEventListener('input',()=>{routeSequence++;routeDerived=false});
 same.addEventListener('change',()=>{wrappers.dropoff.hidden=same.checked;dropoff.required=!same.checked;dropoff.disabled=same.checked||busy;invalidateDrive();reset()});
 routeButton.addEventListener('click',async()=>{if(busy||routeBusy)return;const input=routeInput();if(!input.pickup||!input.dropoff||input.stops.length>3||input.stops.some(s=>s.length>300)){helperStatus.textContent='Enter pickup and drop-off and no more than three valid stop addresses.';return}const seq=++routeSequence,key=JSON.stringify(input);routeBusy=true;routeButton.disabled=true;helperStatus.textContent='Estimating driving time…';try{const r=await post('/secure-rider/excursions/duration',input);if(seq!==routeSequence||key!==JSON.stringify(routeInput()))return;if(!Number.isSafeInteger(r.drivingMinutes)||r.drivingMinutes<0||r.drivingMinutes>1440)throw Error();drive.value=String(r.drivingMinutes);routeDerived=true;helperStatus.textContent='Estimated driving: '+formatDuration(r.drivingMinutes)+'. Add activity and waiting time, then use the suggested duration.'}catch{if(seq===routeSequence)helperStatus.textContent='Driving estimate unavailable. Check your addresses or enter driving time manually.'}finally{routeBusy=false;routeButton.disabled=busy}});
 function syncTour(){const scenic=tour.value==='neighborhood';wrappers.tourArea.hidden=!scenic;area.required=scenic;area.disabled=!scenic||busy;helperNote.textContent=scenic?'Scenic route time is flexible. Enter driving and waiting time manually; address routing only estimates fixed stops.':'Uses the addresses above. Add activity and waiting time; traffic and queues are not included.';invalidateDrive();reset()}
 tour.addEventListener('change',syncTour);
 function selectedMinimum(){const v=venueList.find(v=>v.id===select.value),time=new Date(fields.pickupMs.value).getTime();return Array.isArray(v?.highDemandWindows)&&v.highDemandWindows.some(w=>time>=w.fromMs&&time<w.toMs)?120:60}
 function updateMinimum(){const minimum=selectedMinimum();for(const option of duration.options)option.disabled=Number(option.value)<minimum;if(Number(duration.value)<minimum)duration.value=String(minimum);durationNote.textContent=(minimum===120?'2-hour minimum for this destination. ':'1-hour minimum. ')+'Include travel and stops.'}
 select.addEventListener('change',()=>{const v=venueList.find(v=>v.id===select.value);description.value=v?.label??'';eventAddress.value=venueAddresses[v?.id]??'';if(v&&v.id!=='custom'){tour.value='private';syncTour()}seasonal.open=false;invalidateDrive();updateMinimum();reset()});
 fields.pickupMs.addEventListener('change',()=>{const previous=select.value,ms=new Date(fields.pickupMs.value).getTime();const options=[{id:'custom',label:'Choose my own destination'},...venueList.filter(v=>availableAt(v,Number.isFinite(ms)?ms:serverNowMs)&&(!v.availabilityWindow||v.availabilityWindow.toMs>serverNowMs))];select.replaceChildren();for(const v of options){const option=doc.createElement('option');option.value=v.id;option.textContent=v.label;select.append(option)}seasonal.hidden=options.length<2;if(options.some(v=>v.id===previous))select.value=previous;else{select.value='custom';description.value='';eventAddress.value='';invalidateDrive()}updateMinimum();reset()});
 apply.addEventListener('click',()=>{if(busy)return;if(!drive.value||!activity.value||!drive.checkValidity()||!activity.checkValidity()||Number(drive.value)+Number(activity.value)>1440){helperStatus.textContent='Enter valid times totaling no more than 24 hours.';return}const minutes=Math.max(selectedMinimum(),Math.ceil((Number(drive.value)+Number(activity.value))/15)*15);duration.value=String(minutes);reset();helperStatus.textContent='Suggested duration: '+formatDuration(minutes)+'. Adjust above if needed.'});
 const estimate=doc.createElement('div'),terms=doc.createElement('details'),summary=doc.createElement('summary');estimate.className='brc-excursion-fare';estimate.hidden=true;summary.textContent='Excursion terms';terms.append(summary);
 const ul=doc.createElement('ul');for(const text of riderTerms){const li=doc.createElement('li');li.textContent=text;ul.append(li)}terms.append(ul);
 const consent=doc.createElement('label'),check=doc.createElement('input');consent.className='brc-excursion-consent';check.type='checkbox';check.name='acceptTerms';check.disabled=true;consent.append(check,doc.createTextNode(' I acknowledge the excursion terms and estimate.'));
 const quoteButton=doc.createElement('button');quoteButton.type='button';quoteButton.textContent='Calculate estimate';
 const submit=doc.createElement('button');submit.type='submit';submit.textContent='Submit request';submit.disabled=true;
 const result=doc.createElement('p');result.setAttribute('role','status');terms.hidden=consent.hidden=submit.hidden=true;form.append(quoteButton,estimate,terms,consent,submit,result);
 let quote=null,requestId=null,busy=false;
 function reset(){if(busy)return;quote=null;requestId=null;check.checked=false;check.disabled=true;submit.disabled=true;estimate.replaceChildren();estimate.hidden=true;terms.hidden=consent.hidden=submit.hidden=true;quoteButton.hidden=false;result.textContent=''}
 form.addEventListener('input',ev=>{if(ev.target===drive||ev.target===activity)return;if(ev.target===check){submit.disabled=!quote||!check.checked||busy;return}reset()});
 function draft(){return {pickupMs:new Date(fields.pickupMs.value).getTime(),durationMinutes:Number(duration.value),passengers:Number(passengers.value),itinerary:{type:tour.value==='neighborhood'?'neighborhood':'private',pickup:fields.pickup.value.trim(),dropoff:finalDropoff(),description:[description.value.trim(),...(tour.value==='neighborhood'?['Tour area: '+area.value.trim()]:[]),...(eventAddress.value.trim()?['Event: '+eventAddress.value.trim()]:[]),...routeStops.map(s=>s.value.trim()).filter(Boolean).map(v=>'Stop: '+v)].join(' · '),...(fields.venueId?{venueId:fields.venueId.value}:{})}}}
 async function post(path,body){const r=await fetcher(path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',redirect:'error',cache:'no-store',body:JSON.stringify(body)});if(!r.ok)throw Error();return r.json()}
 function lock(v){busy=v;for(const f of Object.values(fields))f.disabled=v;same.disabled=v;area.disabled=v||tour.value!=='neighborhood';dropoff.disabled=v||same.checked;quoteButton.disabled=v;apply.disabled=v;drive.disabled=v;activity.disabled=v;for(const stop of routeStops)stop.disabled=v;addStop.disabled=v;routeButton.disabled=v||routeBusy;check.disabled=v||!quote;submit.disabled=v||!quote||!check.checked}
 quoteButton.addEventListener('click',async()=>{if(busy||!form.reportValidity())return;reset();const d=draft();if(d.itinerary.description.length>300){result.textContent='Please shorten the event name or stop addresses to fit the itinerary.';return}lock(true);try{const q=await post('/secure-rider/excursions/quote',{draft:d});quote={...q,draft:d};requestId=crypto.randomUUID();for(const [label,amount] of [['Hourly fare',q.estimatedTotalCents-q.pickupFeeCents],['Travel fee',q.pickupFeeCents],['Estimated total',q.estimatedTotalCents],['Reservation credit',q.reservationCents],['Estimated balance',q.estimatedAfterReservationCents]]){const row=doc.createElement('div'),name=doc.createElement('span'),value=doc.createElement('strong');name.textContent=label;value.textContent=currency(amount);row.append(name,value);estimate.append(row)}const note=doc.createElement('p');note.className='brc-excursion-note';note.textContent='The $60 reservation payment is requested after driver review and credited toward your fare.';estimate.append(note);estimate.hidden=false;terms.hidden=consent.hidden=submit.hidden=false;quoteButton.hidden=true;result.textContent='Review your estimate and terms, then submit.'}catch{result.textContent='Unable to verify estimate. Check the itinerary and minimum duration.'}finally{lock(false)}});
 form.addEventListener('submit',async e=>{e.preventDefault();if(busy||!quote||!check.checked)return;lock(true);try{await post('/secure-rider/excursions/request',{draft:quote.draft,requestId,acknowledged:true,policyVersion:quote.policyVersion,estimatedTotalCents:quote.estimatedTotalCents,pickupFeeCents:quote.pickupFeeCents,minimumMinutes:quote.minimumMinutes});result.textContent='Request submitted for driver review. No payment has been taken.';quote=null;await refresh()}catch{result.textContent='Request could not be confirmed. Retry this request or calculate a new estimate.'}finally{lock(false)}});
 container.append(form);
}

const currency=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
const get=async(path,fetcher)=>{const r=await fetcher(path,{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!r.ok)return null;const v=await r.json();return Array.isArray(v?.bookings)&&Number.isSafeInteger(v.serverNowMs)?v:null};

const driverStyles=`
/* Integrated cards are moved outside the tools container. Scope styles to the cards themselves. */
#dispatchList:has(> [data-excursion-id]),#dispatchList.brc-unified-dispatch{max-height:none;overflow:visible;align-items:start}
#dispatchList.brc-unified-dispatch{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0;max-width:100%;box-sizing:border-box}
#dispatchPanel,#brc-excursion-driver,.brc-excursion-diagnostics{min-width:0;max-width:100%;box-sizing:border-box;overflow-wrap:anywhere}
#dispatchList.brc-unified-dispatch [hidden]{display:none!important}
#dispatchList.brc-unified-dispatch .ride-card{border:1px solid #393939;border-radius:12px;background:#141414;padding:14px;display:grid;gap:10px;min-width:0;overflow-wrap:anywhere}
#dispatchList.brc-unified-dispatch .ride-top{flex-wrap:wrap}
#dispatchList.brc-unified-dispatch .ride-meta{font-size:.86rem;line-height:1.5}
#dispatchList.brc-unified-dispatch .ride-name{font-size:1.08rem}
#dispatchList.brc-unified-dispatch .ride-card .badge{font-size:.8rem;white-space:normal}
#dispatchList.brc-unified-dispatch .ride-card select,#dispatchList.brc-unified-dispatch .ride-card button{max-width:100%;min-width:0;min-height:44px;white-space:normal}
#dispatchList.brc-unified-dispatch .brc-ride-kind{font-size:.86rem;color:#ccc;margin:0}
#dispatchList.brc-unified-dispatch .brc-unified-history{grid-column:1/-1;min-width:0;max-width:100%;overflow-wrap:anywhere}
#dispatchList.brc-unified-dispatch .brc-unified-history > *+*{margin-top:10px}
.brc-dispatch-filters{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.brc-dispatch-filters button{flex:1 1 auto;min-height:44px;padding:6px 9px;border:1px solid #555;border-radius:8px;background:#202020;color:#fff;font:inherit}
.brc-dispatch-filters button[aria-pressed=true]{background:#8b2020;border-color:#c33}
#dispatchPanel:has(.brc-dispatch-filters) .dispatch-tabs{display:none}
.brc-excursion-diagnostics{word-break:break-word;white-space:normal}
.brc-excursion-diagnostics details{margin-top:6px}
#dispatchList > [data-excursion-id]{grid-column:1/-1;min-width:0;max-width:100%;box-sizing:border-box}
.brc-driver-card,.brc-driver-card *{min-width:0;overflow-wrap:anywhere}
.brc-driver-card button{white-space:normal}
.brc-excursion-history{min-width:0;max-width:100%;overflow-wrap:anywhere}
.brc-excursion-history > summary{cursor:pointer;font-weight:650}
.brc-excursion-history > .brc-driver-card{margin-top:8px}
@media(max-width:560px){.brc-driver-card dl{grid-template-columns:repeat(2,minmax(0,1fr))}}
.brc-push-status{font-size:.82rem;font-weight:650;line-height:1.4}.brc-push-status.brc-push-available{color:#75e6a0}.brc-push-status.brc-push-unavailable{color:#ffd078}.brc-push-status.brc-push-unknown{color:#bbb}

.brc-driver-excursions{min-width:0;display:grid;gap:12px;color:#fff;padding:0!important;border:0!important;background:transparent!important}
.brc-driver-excursions[hidden],:is(.brc-driver-excursions,.brc-driver-card) [hidden]{display:none!important}
:is(.brc-driver-excursions,.brc-driver-card) h2,:is(.brc-driver-excursions,.brc-driver-card) h3,:is(.brc-driver-excursions,.brc-driver-card) p,:is(.brc-driver-excursions,.brc-driver-card) dl,:is(.brc-driver-excursions,.brc-driver-card) dd{margin:0}
:is(.brc-driver-excursions,.brc-driver-card) h2{font-size:1rem}
.brc-driver-card{border:1px solid #393939;border-radius:12px;background:#141414;padding:14px;display:grid;gap:12px;min-width:0;overflow-wrap:anywhere}
:is(.brc-driver-excursions,.brc-driver-card) .brc-excursion-card{display:grid;gap:9px}
:is(.brc-driver-excursions,.brc-driver-card) .brc-excursion-card h3{font-size:1.08rem;line-height:1.4}
:is(.brc-driver-excursions,.brc-driver-card) .brc-excursion-state{justify-self:start;border:1px solid #665022;border-radius:6px;padding:4px 8px;font-size:.8rem;color:#f4cf79;background:#2c2316;font-weight:700}
:is(.brc-driver-excursions,.brc-driver-card) dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:12px 0;border-block:1px solid #333}
:is(.brc-driver-excursions,.brc-driver-card) dl div{display:grid;gap:4px;min-width:0}
:is(.brc-driver-excursions,.brc-driver-card) dt{color:#bbb;font-size:.75rem;line-height:1.25}
:is(.brc-driver-excursions,.brc-driver-card) dd{font-size:1.02rem;font-weight:750;font-variant-numeric:tabular-nums}
:is(.brc-driver-excursions,.brc-driver-card) .brc-excursion-meta{font-size:.86rem;color:#ccc;line-height:1.5}
:is(.brc-driver-excursions,.brc-driver-card) details{padding:9px 0;border-top:1px solid #333;font-size:.87rem}
:is(.brc-driver-excursions,.brc-driver-card) summary{cursor:pointer;font-weight:650}
:is(.brc-driver-excursions,.brc-driver-card) details p{margin-top:8px;line-height:1.5;color:#ddd}
:is(.brc-driver-excursions,.brc-driver-card) form{display:grid;gap:10px;min-width:0}
:is(.brc-driver-excursions,.brc-driver-card) label{display:grid;gap:5px;font-size:.88rem}
:is(.brc-driver-excursions,.brc-driver-card) label input[type=number]{box-sizing:border-box;width:100%;max-width:180px;min-height:44px;font-size:16px;background:#0d0d0d;color:#fff;border:1px solid #666;border-radius:8px;padding:8px}
:is(.brc-driver-excursions,.brc-driver-card) .brc-review-check{display:flex;align-items:flex-start;gap:8px;line-height:1.4}
:is(.brc-driver-excursions,.brc-driver-card) input[type=checkbox]{width:20px;height:20px;flex:none;accent-color:#c00}
:is(.brc-driver-excursions,.brc-driver-card) button{box-sizing:border-box;min-height:46px;width:100%;border:1px solid #555;border-radius:9px;background:#202020;color:#fff;font:inherit;font-size:.9rem;font-weight:700;padding:9px 12px;cursor:pointer}
:is(.brc-driver-excursions,.brc-driver-card) button.brc-primary{background:#b90000;border-color:#c33}
:is(.brc-driver-excursions,.brc-driver-card) button:disabled{opacity:.5;cursor:default}
:is(.brc-driver-excursions,.brc-driver-card) .brc-excursion-diagnostics{color:#aaa;font-size:.8rem}
@media(max-width:560px){body .topbar{flex-wrap:wrap;gap:6px}body .topbar .brand{flex:1 1 100%;min-width:0}body .topbar .brand-title{white-space:normal}body .topbar .top-actions{margin-left:0;justify-content:flex-end;flex-wrap:wrap;width:100%}}
`;

export function mountDriverExcursions(container,{fetcher=fetch}={}){
 let running=false,rerun=false,disposed=false,enabled=false,interval=null,expiryTimer=null,historyOpen=false;
 const openState=new Map(),pickupEstimates=new Map(),pickupOverrides=new Map(),reviewChecks=new Map();let cards=[],archivedCards=[],filter="all",unifiedHistoryOpen=false,filterBar=null;
 async function pickupEstimate(id){if(!pickupEstimates.has(id)){pickupEstimates.set(id,(async()=>{try{const r=await fetcher('/secure-admin/excursions/pickup-travel',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});if(!r.ok)return null;const v=await r.json();return Number.isSafeInteger(v.minutes)&&v.minutes>=0&&v.minutes<=180?v.minutes:null}catch{return null}})())}return pickupEstimates.get(id)}
 const doc=container.ownerDocument;container.classList.add('brc-driver-excursions');
 const admin=!!doc.getElementById('listNew'),command=!!doc.getElementById('dispatchList'),integrated=admin||command,unified=command&&globalThis.__brcUnifiedDispatchRelease===true;
 const column=status=>admin?(status==='requested'?'listNew':['awaiting_payment','confirmed','active','awaiting_balance'].includes(status)?'listActive':'listDone'):'dispatchList';
 function place(){
  if(!integrated||disposed)return;
  if(unified){
   const target=doc.getElementById('dispatchList');if(!target)return;
   target.classList.add('brc-unified-dispatch');
   if(!filterBar){filterBar=doc.createElement('div');filterBar.className='brc-dispatch-filters';
    for(const [value,label] of [['all','All rides'],['regular','Regular'],['excursion','Excursions']]){const b=doc.createElement('button');b.type='button';b.textContent=label;b.dataset.filter=value;b.addEventListener('click',()=>{filter=value;place()});filterBar.append(b)}target.before(filterBar)}
   Array.from(filterBar.children).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===filter)));
   const existing=target.querySelector('.brc-unified-history');if(existing)unifiedHistoryOpen=existing.open;
   const standard=Array.from(target.querySelectorAll('[data-brc-standard-status]'));
   // Retain actual standard DOM nodes so delegated payment/status controls stay on dispatchList.
   const closed=n=>['COMPLETED','CANCELLED','DECLINED'].includes(n.dataset.brcStandardStatus);
   const clear=standard.filter(n=>closed(n)&&n.dataset.brcPaymentReview==='false');
   const review=standard.filter(n=>closed(n)&&n.dataset.brcPaymentReview!=='false');
   for(const n of review){if(!n.querySelector('.brc-history-review')){const p=doc.createElement('p');p.className='brc-history-review';p.textContent='Payment history requires review';n.append(p)}}
   const active=[...standard.filter(n=>!closed(n)),...review,...cards.map(c=>c.node)].sort((a,b)=>Number(a.dataset.brcStart)-Number(b.dataset.brcStart));
   const past=[...clear,...archivedCards].sort((a,b)=>Number(b.dataset.brcStart)-Number(a.dataset.brcStart));
   const matches=n=>filter==='all'||(filter==='regular'?n.hasAttribute('data-brc-standard-status'):!n.hasAttribute('data-brc-standard-status'));
   // Keep filtered records in the DOM rather than dropping them on filter changes.
   for(const n of [...active,...past])n.hidden=!matches(n);
   const count=doc.getElementById('dispatchText');if(count)count.textContent=(standard.filter(n=>!closed(n)).length+cards.filter(c=>!c.terminal).length)+' active';
   const nodes=[...active];
   if(!active.some(matches)){const empty=doc.createElement('div');empty.className='empty';empty.textContent='No active rides in this view.';nodes.push(empty)}
   if(past.length){const h=doc.createElement('details'),summary=doc.createElement('summary');h.className='brc-unified-history';h.open=unifiedHistoryOpen;summary.textContent='Completed and cancelled rides ('+past.filter(matches).length+')';h.append(summary,...past);h.hidden=!past.some(matches);h.addEventListener('toggle',()=>{if(h.isConnected)unifiedHistoryOpen=h.open});nodes.push(h)}
   target.replaceChildren(...nodes);return;
  }
for(const id of (admin?['listNew','listActive','listDone']:['dispatchList'])){const target=doc.getElementById(id);if(!target)continue;const add=cards.filter(c=>c.column===id).map(c=>c.node);const standard=Array.from(target.children).filter(e=>!e.hasAttribute('data-excursion-id')&&e.hasAttribute('data-brc-start'));if(add.length){for(const e of Array.from(target.children))if(e.classList.contains('empty')||e.classList.contains('empty-text'))e.remove();const all=[...standard,...add].sort((a,b)=>Number(a.dataset.brcStart)-Number(b.dataset.brcStart));all.forEach((node,i)=>{if(node!==target.children[i])target.insertBefore(node,target.children[i]??null)})}if(admin){const count=doc.getElementById({listNew:'countNew',listActive:'countActive',listDone:'countDone'}[id]);if(count)count.textContent=String(standard.length+add.length)}}}
 if(integrated)globalThis.__brcPlaceExcursions=place;
 if(unified)globalThis.__brcRefreshExcursions=()=>refresh();
 async function refresh({automatic=false}={}){
  if(disposed)return;
  if(running){if(!automatic)rerun=true;return}
  if(automatic&&([container,...cards.map(c=>c.node)].some(root=>(root.contains(doc.activeElement)&&['INPUT','SELECT','TEXTAREA'].includes(doc.activeElement?.tagName))||Array.from(root.querySelectorAll('form input')).some(e=>e.type==='checkbox'?e.checked:e.dataset?.edited==='true'))))return;
  running=true;
  for(const card of (integrated?cards.map(c=>c.node):container.querySelectorAll('[data-excursion-id]')))openState.set(card.dataset.excursionId,Array.from(card.querySelectorAll('details')).map(d=>d.open));
  const sectionOpen=new Map(Array.from(container.children).filter(e=>e.tagName==='DETAILS').map(e=>[e.children[0]?.textContent,e.open]));
  const previousHistory=Array.from(container.children).find(e=>e.className==='brc-excursion-history');if(previousHistory)historyOpen=previousHistory.open;
  try{
   const board=await get('/secure-admin/excursions/board',fetcher);
   if(!board||disposed){container.hidden=true;for(const c of cards)c.node.remove();cards=[];return}
   container.hidden=false;enabled=true;
   const heading=doc.createElement('h2');heading.textContent=integrated?'Dispatch tools':'Private excursions';
   const style=doc.createElement('style');style.textContent=driverStyles;const nodes=[style,heading];
   const n=board.notificationSummary;
   const diagnostic=doc.createElement('details'),summary=doc.createElement('summary');summary.textContent='Notification diagnostics';diagnostic.append(summary);
   if(n&&[n.pending,n.accepted,n.review,n.expired,n.suppressed].every(v=>Number.isSafeInteger(v)&&v>=0)){
    const p=doc.createElement('p');p.className='brc-excursion-diagnostics';p.textContent='Last 24h: '+n.pending+' pending · '+n.accepted+' accepted by provider · '+(n.review+n.expired)+' need review · '+n.suppressed+' opted out';diagnostic.append(p);
    if(n.review+n.expired>0){const warning=doc.createElement('p');warning.className='brc-excursion-diagnostics';warning.textContent=(n.review+n.expired)+' notifications need review. Check delivery before contacting riders.';warning.setAttribute('role','status');nodes.push(warning)}
   }
   for(const notice of [...(Array.isArray(board.cancellationNotices)?board.cancellationNotices:[]),...(Array.isArray(board.standardNotices)?board.standardNotices:[])]){
    const line=doc.createElement('details'),label=doc.createElement('summary'),p=doc.createElement('p');const labels={pending:'Queued',accepted:'Accepted by provider (device delivery unconfirmed)',review:'Requires review',expired:'Expired before acceptance',suppressed:'Push unavailable or not opted in'};
    label.textContent=(notice.kind?.startsWith('standard_')?'Regular ride · '+notice.kind.slice(9).replaceAll('_',' '):'Excursion cancellation')+' · '+notice.recipient+' · '+(labels[notice.state]??'Unknown');
    p.textContent='Booking: '+notice.bookingId;line.append(label,p);diagnostic.append(line);
    if(notice.recipient==='rider'&&['review','expired','suppressed'].includes(notice.state)){const warning=doc.createElement('p');warning.className='brc-excursion-diagnostics';warning.textContent=(notice.kind?.startsWith('standard_')?'Regular ride update':'Excursion cancellation')+' · '+(labels[notice.state]??'Unknown')+' — text rider manually if still needed.';nodes.push(warning)}
   }
   nodes.push(diagnostic);
   if(!integrated&&!board.bookings.length){const p=doc.createElement('p');p.textContent='No active excursion bookings.';nodes.push(p)}
   const nextCards=[],nextArchived=[],history=doc.createElement('details'),historySummary=doc.createElement('summary');history.className='brc-excursion-history';history.append(historySummary);let historyCount=0;
   const archived=Array.isArray(board.history)?board.history:[];
   for(const view of [...board.bookings,...archived]){
    const terminal=['completed','cancelled'].includes(view.status),settled=terminal&&view.paymentReviewRequired===false;
    const expired=view.status==='expired'||(view.status==='awaiting_payment'&&board.serverNowMs>=view.holdExpiresMs);
    const card=doc.createElement('div');card.className='brc-driver-card';card.dataset.excursionId=view.id;card.dataset.brcStart=String(view.pickupMs);renderExcursionCard(card,view,{compact:true,nowMs:board.serverNowMs,operationalTiming:true,hideDisabledActions:board.ownerReviewEnabled===true&&view.status==='requested',enabledActions:['arrive','start','finish','no_show',...(board.cancellationEnabled===true&&view.status!=='requested'?['cancel']:[])],onCommand:async command=>{
     if(disposed)return;
     if(command.action==='cancel'&&!globalThis.confirm('Cancel this reservation? Any qualifying reservation payment will be refunded to the rider.'))return;
     const buttons=Array.from(card.querySelectorAll('button'));for(const b of buttons)b.disabled=true;
     try{
      const r=await fetcher(command.action==='cancel'?'/secure-admin/excursions/cancel':'/secure-admin/excursions/timing',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',redirect:'error',body:JSON.stringify(command.action==='cancel'?{id:command.id,expectedRevision:command.expectedRevision,commandId:crypto.randomUUID()}:{...command,commandId:crypto.randomUUID()})});
      if(!r.ok)throw Error();await refresh();
     }catch{const p=doc.createElement('p');p.textContent='Action could not be confirmed. Refresh status before retrying.';card.append(p)}
    }});
    const kind=doc.createElement('p');kind.className='brc-excursion-meta';kind.textContent='EXCURSION';const push=doc.createElement('p');push.className='brc-push-status brc-push-'+(view.pushStatus==='available'?'available':view.pushStatus==='unavailable'?'unavailable':'unknown');push.textContent=view.pushStatus==='available'?'Push enabled':view.pushStatus==='unavailable'?'Text rider manually':'Push status unknown';card.prepend(push);card.prepend(kind);
    const meta=doc.createElement('p');meta.className='brc-excursion-meta';meta.textContent=new Date(view.pickupMs).toLocaleString('en-US',{timeZone:'America/Chicago',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' CT · '+view.durationMinutes+' min · '+view.passengers+' passengers';card.append(meta);
    const itinerary=doc.createElement('details'),itinerarySummary=doc.createElement('summary');itinerarySummary.textContent='View itinerary';itinerary.append(itinerarySummary);
    for(const [label,value] of [['Pickup',view.itinerary.pickup],['Event / stops',view.itinerary.description],['Final destination',view.itinerary.dropoff],['Minimum duration',view.minimum+' min']]){const p=doc.createElement('p');p.textContent=label+': '+value;itinerary.append(p)}card.append(itinerary);
    if(board.ownerReviewEnabled===true){
     const edit=doc.createElement('details'),summary=doc.createElement('summary'),form=doc.createElement('form'),status=doc.createElement('p');summary.textContent='Amend excursion';edit.append(summary,form);status.setAttribute('role','status');
     const fields=[['customerName','Customer name (booking only)',view.customerName??''],['contactPhone','Verified contact phone (+1 ...)',view.contactPhone??''],['pickup','Pickup',view.itinerary.pickup],['dropoff','Final destination',view.itinerary.dropoff],['description','Itinerary / stops',view.itinerary.description],['passengers','Passengers',String(view.passengers)]];
     if(!terminal&&!expired&&view.status!=='awaiting_balance'){fields.push(['durationMinutes','Duration (minutes)',String(view.durationMinutes)]);if(view.status!=='active')fields.push(['pickupMs','Pickup time (date and time with offset)',new Date(view.pickupMs).toISOString()]);}
     if(view.status==='active'||((view.status==='cancelled'||expired)&&view.paidCents===0&&view.pickupMs>board.serverNowMs)){const correction=doc.createElement('button');correction.type='button';correction.textContent=view.status==='active'?'Correct accidental start':'Return unpaid request to review';correction.addEventListener('click',async()=>{if(!globalThis.confirm('Correct the booking status? Prior records remain in the audit history.'))return;correction.disabled=true;try{const r=await fetcher('/secure-admin/excursions/review',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:view.id,expectedRevision:view.revision,action:'amend',commandId:crypto.randomUUID(),reviewed:true,patch:{status:view.status==='active'?'confirmed':'requested'},estimateCents:null})});if(!r.ok)throw Error();await refresh();}catch{status.textContent='Status correction requires review.';correction.disabled=false;}});form.append(correction);}
     const inputs=[];
     for(const [key,title,value] of fields){const label=doc.createElement('label'),input=doc.createElement('input');label.textContent=title;input.type='text';input.value=value;input.required=!['customerName','contactPhone'].includes(key);label.append(input);form.append(label);inputs.push({key,input,value});}
     const save=doc.createElement('button');save.type='submit';save.textContent='Save corrections';form.append(save,status);
     let busy=false;
     form.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const patch={};for(const {key,input,value} of inputs){const v=input.value.trim();if(v!==value)patch[key]=key==='pickupMs'?Date.parse(v):['durationMinutes','passengers'].includes(key)?Number(v):key==='contactPhone'?(v.replace(/[^0-9]/g,'').length===10?'+1'+v.replace(/[^0-9]/g,''):'+'+v.replace(/[^0-9]/g,'')):v;}if(!Object.keys(patch).length)return;
      if(Object.values(patch).some(v=>typeof v==='number'&&!Number.isSafeInteger(v))){status.textContent='Check the date, time and numbers.';return;}
      if(!globalThis.confirm('Save these owner-authorized corrections? Recorded payments remain unchanged.'))return;
      busy=true;save.disabled=true;const command={id:view.id,expectedRevision:view.revision,action:'amend',commandId:crypto.randomUUID(),reviewed:true,patch,estimateCents:null};
      async function send(){return fetcher('/secure-admin/excursions/review',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});}
      try{let r=await send();if(r.status===409){const result=await r.json();if(result.status==='quote_changed'&&Number.isSafeInteger(result.estimateCents)){if(!globalThis.confirm('Approve updated estimated fare of $'+(result.estimateCents/100).toFixed(2)+'?'))return;command.estimateCents=result.estimateCents;r=await send();}}
       if(!r.ok)throw Error();await refresh();}catch{status.textContent='Correction not confirmed. Refresh and check schedule or payment history before retrying.'}finally{busy=false;save.disabled=false;}
     });card.append(edit);
    }
    if(board.ownerReviewEnabled===true&&view.status==='requested'){
     const review=doc.createElement('form');
     const label=doc.createElement('label'),minutes=doc.createElement('input');minutes.type='number';minutes.required=true;minutes.min='0';minutes.max='180';minutes.step='1';label.textContent='Estimated HQ-to-pickup travel time (minutes)';label.append(minutes);review.append(label);
     const routeHint=doc.createElement('p');routeHint.className='brc-excursion-meta';routeHint.textContent=board.pickupTravelEnabled?'Calculating HQ travel time…':'Enter the estimated drive time to pickup.';review.append(routeHint);
     if(pickupOverrides.has(view.id)){minutes.value=pickupOverrides.get(view.id);minutes.dataset.edited='true'}
     minutes.addEventListener('input',()=>{minutes.dataset.edited='true';pickupOverrides.set(view.id,minutes.value);routeHint.textContent='Adjusted travel time (scheduling only).'});
     if(board.pickupTravelEnabled)pickupEstimate(view.id).then(n=>{if(disposed||minutes.dataset.edited==='true')return;if(n!==null){minutes.value=String(n);routeHint.textContent='Estimated from HQ; adjust if needed. Does not change fare.'}else routeHint.textContent='Automatic estimate unavailable. Enter travel minutes manually.'});
     const confirm=doc.createElement('label'),checked=doc.createElement('input');checked.type='checkbox';checked.required=true;checked.checked=reviewChecks.get(view.id)===view.revision;checked.addEventListener('change',()=>{if(checked.checked)reviewChecks.set(view.id,view.revision);else reviewChecks.delete(view.id)});confirm.className='brc-review-check';confirm.append(checked,doc.createTextNode(' I reviewed the itinerary, minimum duration and fare.'));review.append(confirm);
     const approve=doc.createElement('button'),decline=doc.createElement('button'),status=doc.createElement('p');approve.type='submit';approve.textContent='Approve & request deposit';approve.className='brc-primary';decline.type='button';decline.textContent='Decline request';status.setAttribute('role','status');review.append(approve,decline,status);
     let busy=false,commandId=null,lastAction=null;
     async function send(action){
      if(busy)return;busy=true;approve.disabled=decline.disabled=true;
      if(lastAction!==action){commandId=crypto.randomUUID();lastAction=action}
      try{const r=await fetcher('/secure-admin/excursions/review',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:view.id,expectedRevision:view.revision,action,commandId,...(action==='approve'?{reviewed:checked.checked,repositionMinutes:Number(minutes.value)}:{})})});if(!r.ok)throw Error();await refresh()}catch{status.textContent='Review could not be confirmed. Refresh before retrying.'}finally{busy=false;approve.disabled=decline.disabled=false}
     }
     review.addEventListener('submit',e=>{e.preventDefault();if(review.reportValidity())send('approve')});decline.addEventListener('click',()=>send('decline'));card.append(review);
    }
    if(board.ownerReviewEnabled===true&&view.renewalAvailable===true){
     const renew=doc.createElement('button'),status=doc.createElement('p');renew.type='button';renew.textContent='Renew reservation hold';status.setAttribute('role','status');const commandId=crypto.randomUUID();
     renew.addEventListener('click',async()=>{if(!globalThis.confirm('Renew the original reservation hold if the time remains available? No payment will be recorded.'))return;renew.disabled=true;try{const r=await fetcher('/secure-admin/excursions/review',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:view.id,expectedRevision:view.revision,action:'renew',commandId})});if(!r.ok)throw Error();await refresh()}catch{status.textContent='Renewal unavailable. Check availability and reconcile existing payments before retrying.';renew.disabled=false}});card.append(renew,status);
    }
    if(terminal&&!settled){const warning=doc.createElement('p');warning.textContent='Payment or refund requires review';warning.setAttribute('role','status');card.append(warning)}
    if(globalThis.__brcSharedPaymentRelease===true&&view.status!=='requested'&&(!settled||view.paidCents>0)&&!(expired&&view.paymentReviewRequired===false)){
     const payment=doc.createElement('button');payment.type='button';payment.textContent='Review payment';payment.addEventListener('click',async()=>{try{const {openSharedDriverPayment}=await import('./permanent-shared-payment.mjs');await openSharedDriverPayment(view.id,{doc,fetcher})}catch{payment.textContent='Payment unavailable; refresh'}});card.append(payment);
    }
    Array.from(card.querySelectorAll('details')).forEach((d,i)=>{d.open=openState.get(view.id)?.[i]===true});
    if(settled&&unified){nextArchived.push(card)}else if(settled){history.append(card);historyCount++}else if(terminal&&!unified){nodes.push(card)}else if(integrated){const wrapper=doc.createElement('div');wrapper.className='brc-driver-excursions';wrapper.dataset.excursionId=view.id;wrapper.dataset.brcStart=String(view.pickupMs);wrapper.append(card);nextCards.push({column:column(view.status),node:wrapper,terminal})}else nodes.push(card)
   }
   if(historyCount){historySummary.textContent='Completed and cancelled excursions ('+historyCount+')';history.open=historyOpen;nodes.push(history)}
   if(board.refundMaintenanceEnabled===true){
    const refunds=doc.createElement('button'),status=doc.createElement('p');refunds.type='button';refunds.textContent='Process pending reservation refunds';status.setAttribute('role','status');
    refunds.addEventListener('click',async()=>{
     if(!globalThis.confirm('Reconcile closed reservations and submit eligible refunds to the original payment method?'))return;
     refunds.disabled=true;
     try{const r=await fetcher('/secure-admin/excursions/refunds',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store'});if(!r.ok)throw Error();const result=await r.json();status.textContent='Refunds completed: '+result.completed+' · Pending: '+result.pending+' · Review required: '+result.review;}catch{status.textContent='Refund status requires review. Check Square before retrying.'}finally{refunds.disabled=false}
    });const maintenance=doc.createElement('details'),summary=doc.createElement('summary');summary.textContent='Reservation maintenance';maintenance.append(summary,refunds,status);nodes.push(maintenance);
   }
   const refreshButton=doc.createElement('button');refreshButton.type='button';refreshButton.textContent=unified?'Refresh dispatch':'Refresh excursions';refreshButton.addEventListener('click',async()=>{if(unified&&typeof globalThis.loadBookings==='function')await globalThis.loadBookings();await refresh()});nodes.push(refreshButton);
   if(integrated){for(const old of cards)old.node.remove();cards=nextCards;archivedCards=nextArchived;place()}
   container.replaceChildren(...nodes);
   Array.from(container.children).filter(e=>e.tagName==='DETAILS'&&e!==history).forEach(d=>{d.open=sectionOpen.get(d.children[0]?.textContent)===true});
   if(expiryTimer!==null)clearTimeout(expiryTimer);
   const deadlines=board.bookings.filter(v=>v.status==='awaiting_payment'&&v.holdExpiresMs>board.serverNowMs).map(v=>v.holdExpiresMs-board.serverNowMs);
   if(deadlines.length){expiryTimer=setTimeout(()=>refresh(),Math.min(...deadlines)+50);expiryTimer.unref?.()}else expiryTimer=null;
   for(const id of openState.keys())if(![...board.bookings,...archived].some(v=>v.id===id))openState.delete(id);
   for(const id of pickupOverrides.keys())if(!board.bookings.some(v=>v.id===id&&v.status==='requested'))pickupOverrides.delete(id);
   for(const id of pickupEstimates.keys())if(!board.bookings.some(v=>v.id===id&&v.status==='requested'))pickupEstimates.delete(id);
   for(const id of reviewChecks.keys())if(!board.bookings.some(v=>v.id===id&&v.status==='requested'&&v.revision===reviewChecks.get(id)))reviewChecks.delete(id);
  }catch{container.hidden=true;for(const c of cards)c.node.remove();cards=[]}finally{running=false;if(rerun&&!disposed){rerun=false;void refresh()}}
 }
 refresh().finally(()=>{if(enabled&&!disposed){interval=setInterval(()=>refresh({automatic:true}),15000);interval.unref?.()}});
 return ()=>{disposed=true;if(interval!==null)clearInterval(interval);if(expiryTimer!==null)clearTimeout(expiryTimer);for(const card of cards)card.node.remove();if(globalThis.__brcPlaceExcursions===place)delete globalThis.__brcPlaceExcursions;if(unified)delete globalThis.__brcRefreshExcursions;filterBar?.remove();container.hidden=true};
}
export function mountRiderExcursions(container,{fetcher=fetch,allowRequest=false,placesLoader=loadExcursionPlaces}={}){
 let disposed=false,cleanups=[],running=false,rerun=false,expiryTimer=null,historyOpen=false,requestEntry=null,requestPanel=null,clearedIds=[];
 const win=container.ownerDocument.defaultView,historyEnabled=typeof win?.getHiddenSet==='function';
 const hideCleared=set=>{for(const id of clearedIds)set.add(id)};
 if(historyEnabled){win.__brcHideClearedExcursions=hideCleared;win.__brcRefreshRiderExcursions=()=>refresh()}

 async function refresh(){
  if(disposed)return;
  if(running){rerun=true;return}
  running=true;
  try{
   const board=await get('/secure-rider/excursions',fetcher);const renderedAt=Date.now();
   if(disposed||!board||(!board.bookings.length&&!(allowRequest&&board.requestsEnabled))){container.hidden=true;return}
   for(const cleanup of cleanups)cleanup();cleanups=[];
   const doc=container.ownerDocument,nodes=[],style=doc.createElement('style');
   const previousHistory=Array.from(container.children).find(e=>e.className==='brc-excursion-history');if(previousHistory)historyOpen=previousHistory.open;
   const history=doc.createElement('details'),historySummary=doc.createElement('summary');history.className='brc-excursion-history';history.append(historySummary);let historyCount=0;
   style.textContent=riderStyles;nodes.push(style);container.classList.add('brc-rider-excursions');if(board.bookings.length){const heading=doc.createElement('h2');heading.textContent='Private excursions';nodes.push(heading)}
   clearedIds=board.bookings.filter(v=>['completed','cancelled'].includes(v.status)&&v.paymentReviewRequired===false).map(v=>v.id);
   const hidden=historyEnabled?win.getHiddenSet():new Set();
   for(const view of board.bookings){
    if(clearedIds.includes(view.id)&&hidden.has(view.id))continue;
    const section=doc.createElement('section'),title=doc.createElement('h3'),detail=doc.createElement('p');
    section.className='brc-excursion-booking';title.textContent=view.itinerary.venueLabel?view.itinerary.venueLabel+' — '+view.itinerary.description:view.itinerary.description;const fare=view.receipt||view.accrued||view.estimate;
    const terminal=['completed','cancelled'].includes(view.status),settled=terminal&&view.paymentReviewRequired===false;
    const awaiting=view.status==='awaiting_payment',holdOpen=awaiting&&board.serverNowMs<view.holdExpiresMs,reservation=Math.min(fare.balanceCents,Math.max(0,POLICY.reservationCents-view.paidCents));
    const state=doc.createElement('p');state.className='brc-rider-state'+(awaiting?' brc-awaiting-payment':'');state.textContent=awaiting?(holdOpen?'Awaiting reservation payment':'Reservation hold expired'):({requested:'Awaiting driver approval',confirmed:'Reservation confirmed',active:'Excursion in progress',awaiting_balance:'Final payment due',completed:'Completed',cancelled:'Cancelled',expired:'Expired'}[view.status]??view.status.replaceAll('_',' '));
    title.textContent=view.itinerary.description.split(' · Event: ')[0].split(' · Stop ')[0]||title.textContent;
    detail.className='brc-excursion-note';detail.textContent=Number.isFinite(view.pickupMs)?new Date(view.pickupMs).toLocaleString('en-US',{timeZone:'America/Chicago',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' CT · '+formatDuration(view.durationMinutes)+' · '+view.passengers+' passengers':'';
    const prices=doc.createElement('div');prices.className='brc-excursion-fare';
    const row=(label,cents)=>{const div=doc.createElement('div'),name=doc.createElement('span'),value=doc.createElement('strong');name.textContent=label;value.textContent=currency(cents);div.append(name,value);prices.append(div)};
    if(Number.isSafeInteger(fare.hourlyFareCents)&&Number.isSafeInteger(view.pickupFeeCents)){row('Hourly fare',fare.hourlyFareCents);row('Travel fee',view.pickupFeeCents)}
    row(view.receipt?'Final total fare':view.accrued?'Accrued fare':'Estimated total fare',fare.totalCents);
    if(view.paidCents>0)row('Payment received',view.paidCents);
    if(awaiting&&holdOpen){row('Reservation payment required',reservation);row('Estimated balance after reservation',Math.max(0,fare.balanceCents-reservation))}
    else if(view.status==='awaiting_balance'||view.status==='completed')row('Final balance remaining',fare.balanceCents);
    else if((!awaiting||holdOpen)&&!['cancelled','expired'].includes(view.status))row('Estimated remaining fare',fare.balanceCents);
    section.append(title,state,detail,prices);
    const itinerary=doc.createElement('details'),summary=doc.createElement('summary');summary.textContent='View itinerary';itinerary.append(summary);for(const [name,value] of [['Pickup',view.itinerary.pickup],['Event / stops',view.itinerary.description],['Final destination',view.itinerary.dropoff]]){const p=doc.createElement('p');p.textContent=name+': '+value;itinerary.append(p)}section.append(itinerary);
    if(view.alternatePayment){appendApprovedAlternatePayment(section,view.alternatePayment,{now:()=>board.serverNowMs+Math.max(0,Date.now()-renderedAt),readLatest:async()=>{const latest=await get('/secure-rider/excursions',fetcher);return latest.bookings.find(v=>v.id===view.id)?.alternatePayment}})}
    else if(board.paymentsEnabled===true&&['awaiting_payment','awaiting_balance','expired','cancelled'].includes(view.status)&&!(view.paymentReviewRequired===false&&(!awaiting||!holdOpen))){
     const purpose=view.status==='awaiting_balance'?'balance':'reservation',open=doc.createElement('button'),verify=doc.createElement('button'),status=doc.createElement('p'),link=doc.createElement('a');
     open.type=verify.type='button';open.className=link.className='brc-rider-pay';open.textContent=purpose==='balance'?'Pay '+currency(fare.balanceCents)+' final balance':'Pay '+currency(reservation)+' reservation';verify.textContent='Verify payment';status.setAttribute('role','status');link.hidden=true;link.textContent='Continue to secure Square checkout';link.target='_blank';link.rel='noopener noreferrer';
     const canOpen=purpose==='balance'||(view.status==='awaiting_payment'&&board.serverNowMs<view.holdExpiresMs);open.hidden=!canOpen;
     let busy=false;const returnCheck=verifyOnCheckoutReturn(doc,()=>payment('verify'));cleanups.push(()=>returnCheck.dispose());link.addEventListener('click',()=>returnCheck.arm());
     async function payment(action){
      if(busy)return;if(action==='verify')returnCheck.disarm();busy=true;open.disabled=verify.disabled=true;
      try{
       const r=await fetcher('/secure-rider/excursions/payment',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',redirect:'error',cache:'no-store',body:JSON.stringify({bookingId:view.id,purpose,action})});
       if(!r.ok)throw Error();const result=await r.json();
       if(result.status==='created'){
        const url=new URL(result.url);if(url.origin!=='https://square.link'||url.username||url.password||url.search||url.hash||!/^\/u\/[A-Za-z0-9_-]+$/.test(url.pathname))throw Error();
        link.href=url.href;link.hidden=false;open.hidden=true;status.textContent='Complete payment in Square. We will check on your return; verify manually if needed. Do not pay twice.';
       }else if(['confirmed','paid_in_full','refunded','refund_pending'].includes(result.status)){await refresh()}
       else status.textContent=result.status==='pending_review'?'Payment not verified yet. If you paid, wait briefly and verify again.':'Payment needs review. Do not pay again until confirmed.';
      }catch{status.textContent='Payment could not be verified. Do not pay again until confirmed.'}finally{busy=false;open.disabled=verify.disabled=false}
     }
     open.addEventListener('click',()=>payment('open'));verify.addEventListener('click',()=>payment('verify'));section.append(open,link,verify,status);if(canOpen){const support=doc.createElement('p');support.className='brc-excursion-note';support.textContent='Secure online payment powered by Square.';section.append(support);appendAlternatePaymentChoices(section,purpose)}
    }
    if(terminal&&!settled&&view.paymentReviewRequired===true){const review=doc.createElement('p');review.textContent='Payment or refund needs driver review. Contact Big Red before paying again.';section.append(review)}
    if(view.status==='cancelled'&&view.refundStatus==='completed'){const refund=doc.createElement('p');refund.textContent='Reservation refund completed.';section.append(refund)}
    if(view.status==='cancelled'&&view.refundDueCents>0){const refund=doc.createElement('p');refund.textContent='Refund '+currency(view.refundDueCents)+' · '+(view.refundStatus==='completed'?'Completed':'Pending verification');section.append(refund)}
    if(board.cancellationEnabled===true&&['requested','awaiting_payment','confirmed'].includes(view.status)){
     const cancel=doc.createElement('button'),status=doc.createElement('p');cancel.type='button';cancel.textContent='Cancel reservation';status.setAttribute('role','status');const commandId=crypto.randomUUID();
     cancel.addEventListener('click',async()=>{
      if(!globalThis.confirm('Cancel this reservation? Reservation payments are refundable only when you cancel at least 24 hours before pickup.'))return;
      cancel.disabled=true;try{const r=await fetcher('/secure-rider/excursions/cancel',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',redirect:'error',cache:'no-store',body:JSON.stringify({id:view.id,expectedRevision:view.revision,commandId})});if(!r.ok)throw Error();await refresh()}catch{status.textContent='Unable to confirm cancellation. Refresh before retrying.';cancel.disabled=false}
     });section.append(cancel,status);
    }
    if(settled){history.append(section);historyCount++}else nodes.push(section);
   }
   if(historyCount){historySummary.textContent='Completed and cancelled excursions ('+historyCount+')';history.open=historyOpen;nodes.push(history)}
   if(board.bookings.length){const button=doc.createElement('button');button.type='button';button.className='brc-excursion-refresh';button.textContent='Update excursion status';button.addEventListener('click',refresh);nodes.push(button)}
   container.replaceChildren(...nodes);
   if(allowRequest&&board.requestsEnabled===true){
    if(requestEntry&&requestPanel&&!requestPanel.hidden){container.append(requestEntry,requestPanel)}else{
    const entry=doc.createElement('button'),name=doc.createElement('strong'),caption=doc.createElement('span'),panel=doc.createElement('div');entry.type='button';entry.className='brc-excursion-entry';name.textContent='Private Excursions';caption.textContent='Dedicated driver · $60/hr · Waiting included';entry.append(name,caption);panel.hidden=true;entry.setAttribute('aria-expanded','false');
    entry.addEventListener('click',()=>{panel.hidden=!panel.hidden;entry.setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden&&!panel.childElementCount)renderRequest(panel,{fetcher,refresh:()=>{panel.hidden=true;return refresh()},venues:board.venues,serverNowMs:board.serverNowMs,placesLoader})});
    requestEntry=entry;requestPanel=panel;container.append(entry,panel);
    }
   }
   if(expiryTimer!==null)clearTimeout(expiryTimer);
   const deadlines=board.bookings.filter(v=>v.status==='awaiting_payment'&&v.holdExpiresMs>board.serverNowMs).map(v=>v.holdExpiresMs-board.serverNowMs);
   if(deadlines.length){expiryTimer=setTimeout(()=>refresh(),Math.min(...deadlines)+50);expiryTimer.unref?.()}else expiryTimer=null;
   container.hidden=false;
  }catch{container.hidden=true}finally{running=false;if(rerun&&!disposed){rerun=false;void refresh()}}
 }
 refresh();return ()=>{disposed=true;if(historyEnabled&&win.__brcHideClearedExcursions===hideCleared){delete win.__brcHideClearedExcursions;delete win.__brcRefreshRiderExcursions}if(expiryTimer!==null)clearTimeout(expiryTimer);for(const cleanup of cleanups)cleanup();cleanups=[];container.hidden=true};
}


