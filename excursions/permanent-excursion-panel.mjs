// Shared permanent-app mount. No network call until explicitly mounted;
// a disabled/unavailable server route leaves the existing screen unchanged.
import {renderExcursionCard} from './command-center-card.mjs';
import {riderTerms} from './rider-request.mjs';
function renderRequest(container,{fetcher,refresh,venues}){
 const doc=container.ownerDocument,form=doc.createElement('form'),heading=doc.createElement('h3');heading.textContent='Request a private excursion';form.append(heading);
 const fields={};
 function field(key,label,type='text'){
  const wrapper=doc.createElement('label'),input=doc.createElement('input');wrapper.textContent=label;input.type=type;input.required=true;input.name=key;wrapper.append(input);form.append(wrapper);fields[key]=input;return input;
 }
 if(Array.isArray(venues)&&venues.length){
  const label=doc.createElement('label'),select=doc.createElement('select');label.textContent='Destination';select.name='venueId';select.required=true;
  for(const v of [{id:'',label:'Choose a destination'},...venues,{id:'custom',label:'Other / custom itinerary'}]){const option=doc.createElement('option');option.value=v.id;option.textContent=v.label;select.append(option)}
  label.append(select);form.append(label);fields.venueId=select;
 }
 field('pickup','Pickup address');field('dropoff','Final drop-off');field('description','Itinerary or destination');
 field('pickupMs','Pickup date and time (device local time)','datetime-local');
 const duration=field('durationMinutes','Duration (minutes)','number');duration.min='60';duration.max='1440';duration.step='15';duration.value='120';
 const passengers=field('passengers','Passengers','number');passengers.min='1';passengers.max='4';passengers.value='1';
 const estimate=doc.createElement('p'),terms=doc.createElement('details'),summary=doc.createElement('summary');summary.textContent='Excursion terms';terms.append(summary);
 const ul=doc.createElement('ul');for(const text of riderTerms){const li=doc.createElement('li');li.textContent=text;ul.append(li)}terms.append(ul);
 const consent=doc.createElement('label'),check=doc.createElement('input');check.type='checkbox';check.disabled=true;consent.append(check,doc.createTextNode(' I acknowledge the excursion terms and estimate.'));
 const quoteButton=doc.createElement('button');quoteButton.type='button';quoteButton.textContent='Calculate estimate';
 const submit=doc.createElement('button');submit.type='submit';submit.textContent='Submit request';submit.disabled=true;
 const result=doc.createElement('p');result.setAttribute('role','status');form.append(quoteButton,estimate,terms,consent,submit,result);
 let quote=null,requestId=null,busy=false;
 function reset(){if(busy)return;quote=null;requestId=null;check.checked=false;check.disabled=true;submit.disabled=true;estimate.textContent='';result.textContent=''}
 form.addEventListener('input',ev=>{if(ev.target===check){submit.disabled=!quote||!check.checked||busy;return}reset()});
 function draft(){return {pickupMs:new Date(fields.pickupMs.value).getTime(),durationMinutes:Number(duration.value),passengers:Number(passengers.value),itinerary:{type:'private',pickup:fields.pickup.value.trim(),dropoff:fields.dropoff.value.trim(),description:fields.description.value.trim(),...(fields.venueId?{venueId:fields.venueId.value}:{})}}}
 async function post(path,body){const r=await fetcher(path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',redirect:'error',cache:'no-store',body:JSON.stringify(body)});if(!r.ok)throw Error();return r.json()}
 function lock(v){busy=v;for(const f of Object.values(fields))f.disabled=v;quoteButton.disabled=v;check.disabled=v||!quote;submit.disabled=v||!quote||!check.checked}
 quoteButton.addEventListener('click',async()=>{if(busy||!form.reportValidity())return;reset();lock(true);try{const d=draft();const q=await post('/secure-rider/excursions/quote',{draft:d});quote={...q,draft:d};requestId=crypto.randomUUID();estimate.textContent='Estimated total '+currency(q.estimatedTotalCents)+' · Pickup fee '+currency(q.pickupFeeCents)+' · Reservation credit '+currency(q.reservationCents)+' · Estimated balance '+currency(q.estimatedAfterReservationCents);result.textContent='Review terms before submitting.'}catch{result.textContent='Unable to verify estimate. Check the itinerary and minimum duration.'}finally{lock(false)}});
 form.addEventListener('submit',async e=>{e.preventDefault();if(busy||!quote||!check.checked)return;lock(true);try{await post('/secure-rider/excursions/request',{draft:quote.draft,requestId,acknowledged:true,policyVersion:quote.policyVersion,estimatedTotalCents:quote.estimatedTotalCents,pickupFeeCents:quote.pickupFeeCents,minimumMinutes:quote.minimumMinutes});result.textContent='Request submitted for driver review. No payment has been taken.';quote=null;await refresh()}catch{result.textContent='Request could not be confirmed. Retry this request or calculate a new estimate.'}finally{lock(false)}});
 container.append(form);
}

const currency=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
const get=async(path,fetcher)=>{const r=await fetcher(path,{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!r.ok)return null;const v=await r.json();return Array.isArray(v?.bookings)&&Number.isSafeInteger(v.serverNowMs)?v:null};
export function mountDriverExcursions(container,{fetcher=fetch}={}){
 let running=false,disposed=false,enabled=false,interval=null;
 const doc=container.ownerDocument;
 async function refresh(){
  if(running||disposed)return;running=true;
  try{
   const board=await get('/secure-admin/excursions/board',fetcher);
   if(!board||disposed){container.hidden=true;return}
   container.hidden=false;enabled=true;
   const heading=doc.createElement('h2');heading.textContent='Private excursions';
   const nodes=[heading];
   const n=board.notificationSummary;
   if(n&&[n.pending,n.accepted,n.review,n.expired,n.suppressed].every(v=>Number.isSafeInteger(v)&&v>=0)){const p=doc.createElement("p");p.textContent="Booking push alerts (last 24h): "+n.pending+" pending · "+n.accepted+" accepted by provider · "+(n.review+n.expired)+" need review · "+n.suppressed+" opted out";p.setAttribute("role","status");nodes.push(p)}
   if(!board.bookings.length){const p=doc.createElement('p');p.textContent='No active excursion bookings.';nodes.push(p)}
   for(const view of board.bookings){
    const card=doc.createElement('div');renderExcursionCard(card,view,{nowMs:board.serverNowMs,operationalTiming:true,hideDisabledActions:board.ownerReviewEnabled===true&&view.status==='requested',enabledActions:['arrive','start','finish','no_show',...(board.cancellationEnabled===true&&view.status!=='requested'?['cancel']:[])],onCommand:async command=>{
     if(disposed)return;
     if(command.action==='cancel'&&!globalThis.confirm('Cancel this reservation? Any qualifying reservation payment will be refunded to the rider.'))return;
     const buttons=Array.from(card.querySelectorAll('button'));for(const b of buttons)b.disabled=true;
     try{
      const r=await fetcher(command.action==='cancel'?'/secure-admin/excursions/cancel':'/secure-admin/excursions/timing',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',redirect:'error',body:JSON.stringify(command.action==='cancel'?{id:command.id,expectedRevision:command.expectedRevision,commandId:crypto.randomUUID()}:{...command,commandId:crypto.randomUUID()})});
      if(!r.ok)throw Error();await refresh();
     }catch{const p=doc.createElement('p');p.textContent='Action could not be confirmed. Refresh status before retrying.';card.append(p)}
    }});
    if(board.ownerReviewEnabled===true&&view.status==='requested'){
     const review=doc.createElement('form'),details=doc.createElement('p');details.textContent='Pickup: '+view.itinerary.pickup+' · Drop-off: '+view.itinerary.dropoff+' · '+new Date(view.pickupMs).toLocaleString()+' · '+view.durationMinutes+' min · '+view.passengers+' passengers · Minimum '+view.minimum+' min';review.append(details);
     const label=doc.createElement('label'),minutes=doc.createElement('input');minutes.type='number';minutes.required=true;minutes.min='0';minutes.max='180';minutes.step='1';label.textContent='Positioning time (minutes)';label.append(minutes);review.append(label);
     const confirm=doc.createElement('label'),checked=doc.createElement('input');checked.type='checkbox';checked.required=true;confirm.append(checked,doc.createTextNode(' I reviewed the itinerary, minimum duration and fare.'));review.append(confirm);
     const approve=doc.createElement('button'),decline=doc.createElement('button'),status=doc.createElement('p');approve.type='submit';approve.textContent='Approve and hold';decline.type='button';decline.textContent='Decline request';status.setAttribute('role','status');review.append(approve,decline,status);
     let busy=false,commandId=null,lastAction=null;
     async function send(action){
      if(busy)return;busy=true;approve.disabled=decline.disabled=true;
      if(lastAction!==action){commandId=crypto.randomUUID();lastAction=action}
      try{const r=await fetcher('/secure-admin/excursions/review',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:view.id,expectedRevision:view.revision,action,commandId,...(action==='approve'?{reviewed:checked.checked,repositionMinutes:Number(minutes.value)}:{})})});if(!r.ok)throw Error();await refresh()}catch{status.textContent='Review could not be confirmed. Refresh before retrying.'}finally{busy=false;approve.disabled=decline.disabled=false}
     }
     review.addEventListener('submit',e=>{e.preventDefault();if(review.reportValidity())send('approve')});decline.addEventListener('click',()=>send('decline'));card.append(review);
    }
    nodes.push(card)
   }
   if(board.refundMaintenanceEnabled===true){
    const refunds=doc.createElement('button'),status=doc.createElement('p');refunds.type='button';refunds.textContent='Process pending reservation refunds';status.setAttribute('role','status');
    refunds.addEventListener('click',async()=>{
     if(!globalThis.confirm('Reconcile closed reservations and submit eligible refunds to the original payment method?'))return;
     refunds.disabled=true;
     try{const r=await fetcher('/secure-admin/excursions/refunds',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store'});if(!r.ok)throw Error();const result=await r.json();status.textContent='Refunds completed: '+result.completed+' · Pending: '+result.pending+' · Review required: '+result.review;}catch{status.textContent='Refund status requires review. Check Square before retrying.'}finally{refunds.disabled=false}
    });nodes.push(refunds,status);
   }
   const refreshButton=doc.createElement('button');refreshButton.type='button';refreshButton.textContent='Refresh excursions';refreshButton.addEventListener('click',()=>refresh());nodes.push(refreshButton);
   container.replaceChildren(...nodes);
  }catch{container.hidden=true}finally{running=false}
 }
 refresh().finally(()=>{if(enabled&&!disposed)interval=setInterval(refresh,15000)});
 return ()=>{disposed=true;if(interval!==null)clearInterval(interval);container.hidden=true};
}
export function mountRiderExcursions(container,{fetcher=fetch,allowRequest=false}={}){
 let disposed=false;
 async function refresh(){
  try{
   const board=await get('/secure-rider/excursions',fetcher);
   if(disposed||!board||(!board.bookings.length&&!(allowRequest&&board.requestsEnabled))){container.hidden=true;return}
   const doc=container.ownerDocument,nodes=[],heading=doc.createElement('h2');heading.textContent='Private excursions';nodes.push(heading);
   for(const view of board.bookings){
    const section=doc.createElement('section'),title=doc.createElement('h3'),detail=doc.createElement('p');
    title.textContent=view.itinerary.venueLabel?view.itinerary.venueLabel+' — '+view.itinerary.description:view.itinerary.description;const fare=view.receipt||view.accrued||view.estimate;
    detail.textContent=view.status.replaceAll('_',' ')+' · '+currency(fare.totalCents)+' · Remaining '+currency(fare.balanceCents);
    section.append(title,detail);
    if(board.paymentsEnabled===true&&['awaiting_payment','awaiting_balance','expired','cancelled'].includes(view.status)){
     const purpose=view.status==='awaiting_balance'?'balance':'reservation',open=doc.createElement('button'),verify=doc.createElement('button'),status=doc.createElement('p'),link=doc.createElement('a');
     open.type=verify.type='button';open.textContent=purpose==='balance'?'Open final payment':'Open reservation payment';verify.textContent='Verify payment';status.setAttribute('role','status');link.hidden=true;link.textContent='Continue to secure Square checkout';link.target='_blank';link.rel='noopener noreferrer';
     const canOpen=purpose==='balance'||(view.status==='awaiting_payment'&&board.serverNowMs<view.holdExpiresMs);open.hidden=!canOpen;
     let busy=false;
     async function payment(action){
      if(busy)return;busy=true;open.disabled=verify.disabled=true;
      try{
       const r=await fetcher('/secure-rider/excursions/payment',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',redirect:'error',cache:'no-store',body:JSON.stringify({bookingId:view.id,purpose,action})});
       if(!r.ok)throw Error();const result=await r.json();
       if(result.status==='created'){
        const url=new URL(result.url);if(url.origin!=='https://square.link'||url.username||url.password||url.search||url.hash||!/^\/u\/[A-Za-z0-9_-]+$/.test(url.pathname))throw Error();
        link.href=url.href;link.hidden=false;status.textContent='Open Square checkout to pay. Return here and verify payment.';
       }else if(['confirmed','paid_in_full','refunded','refund_pending'].includes(result.status)){await refresh()}
       else status.textContent=result.status==='pending_review'?'Payment not verified yet. If you paid, wait briefly and verify again.':'Payment needs review. Do not pay again until confirmed.';
      }catch{status.textContent='Payment could not be verified. Do not pay again until confirmed.'}finally{busy=false;open.disabled=verify.disabled=false}
     }
     open.addEventListener('click',()=>payment('open'));verify.addEventListener('click',()=>payment('verify'));section.append(open,link,verify,status);
    }
    if(view.status==='cancelled'&&view.refundStatus==='completed'){const refund=doc.createElement('p');refund.textContent='Reservation refund completed.';section.append(refund)}
    if(view.status==='cancelled'&&view.refundDueCents>0){const refund=doc.createElement('p');refund.textContent='Refund '+currency(view.refundDueCents)+' · '+(view.refundStatus==='completed'?'Completed':'Pending verification');section.append(refund)}
    if(board.cancellationEnabled===true&&['requested','awaiting_payment','confirmed'].includes(view.status)){
     const cancel=doc.createElement('button'),status=doc.createElement('p');cancel.type='button';cancel.textContent='Cancel reservation';status.setAttribute('role','status');const commandId=crypto.randomUUID();
     cancel.addEventListener('click',async()=>{
      if(!globalThis.confirm('Cancel this reservation? Reservation payments are refundable only when you cancel at least 24 hours before pickup.'))return;
      cancel.disabled=true;try{const r=await fetcher('/secure-rider/excursions/cancel',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',redirect:'error',cache:'no-store',body:JSON.stringify({id:view.id,expectedRevision:view.revision,commandId})});if(!r.ok)throw Error();await refresh()}catch{status.textContent='Unable to confirm cancellation. Refresh before retrying.';cancel.disabled=false}
     });section.append(cancel,status);
    }
    nodes.push(section);
   }
   const button=doc.createElement('button');button.type='button';button.textContent='Refresh excursions';button.addEventListener('click',refresh);nodes.push(button);container.replaceChildren(...nodes);if(allowRequest&&board.requestsEnabled===true)renderRequest(container,{fetcher,refresh,venues:board.venues});container.hidden=false;
  }catch{container.hidden=true}
 }
 refresh();return ()=>{disposed=true;container.hidden=true};
}

