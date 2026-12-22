// Shared owner manual-excursion client state. No DOM assumptions or legacy fallback.
// The existing form must call setDraft on EVERY common or excursion field change.
const path='/secure-admin/excursions/manual';
const draftKeys=['phone','pickupMs','durationMinutes','passengers','eventName','eventAddress','pickup','stops','dropoff','venueId'];
const estimateKeys=['estimatedTotalCents','pickupFeeCents','minimumMinutes','policyVersion'];
const snapshot=v=>JSON.parse(JSON.stringify(v));
const key=d=>JSON.stringify(draftKeys.map(k=>d[k]));
const whole=v=>Number.isSafeInteger(v)&&v>=0;
function validQuote(e){return e&&whole(e.estimatedTotalCents)&&whole(e.pickupFeeCents)&&[60,120].includes(e.minimumMinutes)&&typeof e.policyVersion==='string'&&e.policyVersion.length>0&&e.reservationCents===6000&&e.hourlyCents===6000&&e.estimatedAfterReservationCents===e.estimatedTotalCents-e.reservationCents&&e.estimatedAfterReservationCents>=0}
export function createManualExcursionClient({fetcher=fetch,randomId=()=>crypto.randomUUID(),recoveryStore}={}){
 const storageKey='brc-owner-manual-excursion-request';
 let restored;try{restored=recoveryStore?.getItem(storageKey)}catch{}
 let draft=null,draftKey=null,quote=null,consent=null,sequence=0,attempt=typeof restored==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(restored)?{action:'recover',requestId:restored}:null,busy=false,completed=null;
 const clearRecovery=()=>{try{recoveryStore?.removeItem(storageKey)}catch{}};
 const view=()=>({estimate:quote?snapshot(quote):null,consentAccepted:!!consent,canCreate:!!quote&&!!consent&&!busy&&!attempt&&!completed,submitting:busy,needsRecovery:!!attempt&&!busy,completed:completed?snapshot(completed):null});
 function setDraft(next){
  const copy=Object.fromEntries(draftKeys.map(k=>[k,snapshot(next[k])])),nextKey=key(copy);
  if(nextKey===draftKey)return view();
  if(attempt||busy||completed)throw Error('Resolve or close the existing request before changing the itinerary');
  draft=copy;draftKey=nextKey;quote=consent=null;sequence++;return view();
 }
 async function call(input){
  const r=await fetcher(path,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  return {code:r.status,body:await r.json()};
 }
 async function refreshQuote(){
  if(!draft||attempt||busy||completed)throw Error('New quote unavailable');
  const seq=++sequence;quote=consent=null;
  const {code,body}=await call({action:'quote',draft:snapshot(draft)});
  if(seq!==sequence)return null;
  if(code!==200||body?.status!=='quote'||!validQuote(body.estimate))throw Error('Quote unavailable');
  quote=snapshot(body.estimate);return view();
 }
 function acceptConsent(method){
  if(!quote||busy||attempt||completed||!['verbal','written','in_person'].includes(method))throw Error('Reviewed quote and consent method required');
  consent={accepted:true,method};return view();
 }
 function revokeConsent(){if(attempt||busy||completed)throw Error('Existing request requires review');consent=null;return view()}
 async function sendAttempt(){
  if(!attempt||busy)throw Error('No retryable request');
  busy=true;
  try{
   const {code,body}=await call(attempt);
   if(code===200&&body?.status==='requested'&&typeof body.bookingId==='string'&&body.bookingId.startsWith('excursion-manual-')&&Number.isSafeInteger(body.revision)&&body.revision>=1){completed=snapshot(body);attempt=null;clearRecovery();return snapshot(body)}
   if(code===409&&body?.status==='quote_changed'&&validQuote(body.estimate)){attempt=null;clearRecovery();quote=snapshot(body.estimate);consent=null;return snapshot(body)}
   if(code===409&&body?.status==='identity_review_required'){attempt=null;clearRecovery();consent=null;return snapshot(body)}
   if(code===200&&attempt.action==='recover'&&body?.status==='closed_uncreated'){attempt=null;clearRecovery();return snapshot(body)}
   // Conflict or ambiguous delivery stays locked to the exact attempt ID and payload.
   throw Error('Request needs review; retry the same request, not a new one');
  }finally{busy=false}
 }
 async function submit(){
  if(!view().canCreate)throw Error('Current quote and customer consent required');
  const requestId=randomId();if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(requestId))throw Error('Invalid request identity');
  if(recoveryStore)recoveryStore.setItem(storageKey,requestId);
  attempt={action:'create',draft:snapshot(draft),requestId,estimate:Object.fromEntries(estimateKeys.map(k=>[k,quote[k]])),consent:snapshot(consent)};
  sequence++;
  return sendAttempt();
 }
 function reset(){if(attempt||busy)throw Error('Resolve the existing request first');draft=draftKey=quote=consent=completed=null;sequence++;return view()}
 return Object.freeze({setDraft,refreshQuote,acceptConsent,revokeConsent,submit,retry:sendAttempt,reset,view});
}

// Served only by the authenticated staging fixture page; reuse the same client.
export function manualExcursionBrowserSource(){
 return [`const path=${JSON.stringify(path)},draftKeys=${JSON.stringify(draftKeys)},estimateKeys=${JSON.stringify(estimateKeys)};`,`const snapshot=${snapshot.toString()},key=${key.toString()},whole=${whole.toString()};`,validQuote.toString(),createManualExcursionClient.toString()].join('\n');
}
