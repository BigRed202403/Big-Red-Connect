import {safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
// Command Center adapter. Activate only via trusted page release; failed calls
// never fall back to public/legacy dispatch endpoints.
const path='/secure-admin/standard-bookings';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const statuses=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const closed=new Set(['COMPLETED','CANCELLED','DECLINED']);
const manualQuoteMessages=Object.freeze({
 QUOTE_ROUTE_BUDGET:'Daily routing allowance reached. Try after the next reset (6 PM CST / 7 PM CDT).',
 QUOTE_PENDING:'This quote is still being processed. Wait briefly, then estimate again.',
 QUOTE_ROUTE_VERIFICATION:'Route could not be verified. Check the exact pickup, stop and destination addresses.',
 PASSENGER_CAPACITY_EXCEEDED:'Maximum four passengers per ride.',
 QUOTE_CACHE_READ_UNAVAILABLE:'Fare estimate service is temporarily unavailable. Try again shortly.',
 QUOTE_CACHE_WRITE_UNAVAILABLE:'Fare estimate service is temporarily unavailable. Try again shortly.',
 QUOTE_ROUTE_RESPONSE:'Route calculation is temporarily unavailable. Try again shortly.',
 QUOTE_ROUTE_UNAVAILABLE:'Route calculation is temporarily unavailable. Try again shortly.',
 QUOTE_PRICING_UNAVAILABLE:'Fare calculation is temporarily unavailable. Try again shortly.',
 QUOTE_LEASE_EXPIRED:'The estimate expired. Tap Estimate Fare again.'
});
const quoteFailureMessage=e=>typeof e?.code==='string'&&Object.hasOwn(manualQuoteMessages,e.code)?manualQuoteMessages[e.code]:'Estimate unavailable. Check trip details and retry.';

export function createSecureDriverBookingClient({fetcher=fetch,randomId=()=>crypto.randomUUID(),confirmBufferOverride=globalThis.confirm}={}){
 const revisions=new Map(),commands=new Map();let refreshSequence=0;
 async function json(url,options={}){
  const r=await fetcher(url,{credentials:'same-origin',cache:'no-store',redirect:'error',...options});
  if(!r.ok)throw Error('Secure dispatch unavailable: '+r.status);
  const b=await r.json();return b;
 }
 return Object.freeze({
  async list(scope='active'){
   const version=++refreshSequence,b=await json(path);
   if(!Array.isArray(b?.bookings)||b.bookings.some(r=>!id(r?.booking?.id)||!statuses.has(r.booking.status)||!Number.isSafeInteger(r.revision)||r.revision<1))throw Error('Invalid secure dispatch response');
   if(version!==refreshSequence)return null;
   const rows=b.bookings;revisions.clear();
   for(const row of rows){
    revisions.set(row.booking.id,row.revision);
    for(const [key,c] of commands)if(c.id===row.booking.id&&c.revision!==row.revision)commands.delete(key);
   }
   return rows.map(r=>r.booking).filter(r=>scope==='all'||!closed.has(r.status));
  },
  async edit(bookingId,draft,estimateCents=null){
   const revision=revisions.get(bookingId);if(!id(bookingId)||!Number.isSafeInteger(revision))throw Error('Refresh booking before editing');
   const key=JSON.stringify(['edit',bookingId,revision,draft]);let c=commands.get(key);if(!c){c={id:bookingId,revision,commandId:randomId()};commands.set(key,c)}
   const r=await fetcher(path+'/edit',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:bookingId,expectedRevision:revision,commandId:c.commandId,draft,estimateCents})});
   const b=await r.json();if(r.status===409&&['quote_changed','identity_review_required','conflict'].includes(b?.status))return b;
   if(!r.ok||b?.status!=='updated'||!Number.isSafeInteger(b.revision))throw Error('Edit unconfirmed');
   refreshSequence++;revisions.set(bookingId,b.revision);commands.delete(key);return b;
  },
  quoteFailureMessage,
  async manual(input){
   const r=await fetcher(path+'/manual',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
   const result=await r.json();if(r.status===409&&result?.status==='quote_changed')return result;
   if(!r.ok||!['quote','requested'].includes(result?.status)){
    const e=Error('Manual dispatch unavailable');
    if(input?.action==='quote'&&typeof result?.code==='string'&&Object.hasOwn(manualQuoteMessages,result.code)&&((r.status===400&&result.code==='PASSENGER_CAPACITY_EXCEEDED')||(r.status===503&&result.code!=='PASSENGER_CAPACITY_EXCEEDED')))e.code=result.code;
    throw e;
   }
   return result;
  },
  async payment(bookingId){
   if(!id(bookingId))throw Error("Invalid booking");const v=await json("/secure-admin/driver/payment?id="+encodeURIComponent(bookingId));if(v?.bookingId!==bookingId||v.rideKind!=="standard"||!Number.isSafeInteger(v.revision))throw Error("Payment review unavailable");return v;
  },
  async checkout(bookingId,action){
   if(!id(bookingId)||!["open","verify","recover"].includes(action))throw Error("Invalid checkout");const r=await json("/secure-admin/driver/checkout",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({bookingId,action})});if(r?.status==="created"&&safeHostedCheckoutLink(r.url,"production"))return r;if(["paid_in_full","pending_review","review_required","recovered"].includes(r?.status))return {status:r.status};throw Error("Checkout requires review");
  },
  async settle(bookingId,view,confirmedReceived=false){
   if(!id(bookingId)||view?.bookingId!==bookingId||view.rideKind!=="standard"||!(view.status==="balance_due"&&!view.reviewRequired||view.paymentMethod==="square"&&view.status==="review_required")||!Number.isSafeInteger(view.revision)||!["square","cash","cash_app","venmo"].includes(view.paymentMethod)||(view.paymentMethod!=="square"&&confirmedReceived!==true))throw Error("Payment requires review");
   const b=await json("/secure-admin/driver/settlement",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:bookingId,expectedRevision:view.revision,action:view.paymentMethod==="square"?"verify_square":"record_received",...(view.paymentMethod!=="square"?{confirmedReceived:true}:{})})});if(b?.ok!==true)throw Error("Settlement unconfirmed");return b;
  },
  async update(bookingId,status,paymentMethod){
   const revision=revisions.get(bookingId);
   if(!id(bookingId)||!statuses.has(status)||status==='REQUESTED'||!Number.isSafeInteger(revision))throw Error('Refresh booking before editing');
   if(paymentMethod!==undefined&&(status!=="ACCEPTED"||!["square","cash","cash_app","venmo"].includes(paymentMethod)))throw Error("Invalid payment method");
   const key=JSON.stringify([bookingId,revision,status,paymentMethod]);let c=commands.get(key);
   if(!c){c={id:bookingId,revision,commandId:randomId()};commands.set(key,c)}
   const send=async(commandId,bufferOverride=false)=>{
    const r=await fetcher(path+'?id='+encodeURIComponent(bookingId),{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,expectedRevision:revision,commandId,...(paymentMethod?{paymentMethod}:{}),...(bufferOverride?{bufferOverride:true}:{})})});
    let body;try{body=await r.json()}catch{throw Error('Secure dispatch unavailable: '+r.status)}
    return {r,body};
   };
   let {r,body:b}=await send(c.commandId);
   if(status==='ACCEPTED'&&r.status===409&&b?.code==='BUFFER_OVERRIDE_REQUIRED'){
    if(typeof confirmBufferOverride!=='function'||!confirmBufferOverride('The prior ride has completed, but its 15-minute buffer is still in effect. Override this buffer for this ride?'))throw Error('Buffer override declined');
    const overrideKey=JSON.stringify([bookingId,revision,status,paymentMethod,'bufferOverride']);let approved=commands.get(overrideKey);
    if(!approved){approved={id:bookingId,revision,commandId:randomId()};commands.set(overrideKey,approved)}
    ({r,body:b}=await send(approved.commandId,true));
   }
   if(!r.ok)throw Error('Secure dispatch unavailable: '+r.status);
   if(b?.ok!==true||!Number.isSafeInteger(b.revision)||b.revision<revision)throw Error('Dispatch update unconfirmed');
   refreshSequence++;revisions.set(bookingId,b.revision);commands.delete(key);return b;
  }
 });
}


// Owner-assisted bookings have no implicit tender; require an explicit selection.
export function chooseAcceptanceTender(booking,status,ask=globalThis.prompt){
 if(status!=='ACCEPTED'||booking?.status!=='REQUESTED'||['card','square','cash','cash_app','venmo'].includes(booking.metadata?.paymentPreference))return undefined;
 const raw=ask('Select payment method for this ride: cash, card, cash app, or venmo.');
 const method=typeof raw==='string'?({'cash':'cash','card':'square','cash app':'cash_app','venmo':'venmo'}[raw.trim().toLowerCase()]):null;
 if(!method)throw Error('Payment method required; ride not accepted');
 return method;
}
export async function reviewDriverSettlement(client,id,{confirm=globalThis.confirm,notify=globalThis.alert,legacyOnly=false}={}){
 if(!legacyOnly&&globalThis.__brcSharedPaymentRelease===true){const {openSharedDriverPayment}=await import('./permanent-shared-payment.mjs');return openSharedDriverPayment(id,{notify,onLegacyRecovery:()=>reviewDriverSettlement(client,id,{confirm,notify,legacyOnly:true})})}
 const v=await client.payment(id);
 if(v.status==='paid'){notify('Payment already recorded.');return}
 if(v.paymentMethod==='square'&&['balance_due','review_required'].includes(v.status)){
  const action=globalThis.prompt('Card payment: enter open (create or resume secure checkout), verify (check existing payment), or recover (locate an uncertain checkout).');
  if(!['open','verify','recover'].includes(action))return;
  if(action==='open'&&!confirm('Open Square checkout for the locked fare? No card will be charged until the rider pays.'))return;
  const result=await client.checkout(id,action);
  if(result.status==='created'){try{await globalThis.navigator.clipboard.writeText(result.url);notify('Square checkout link copied. Share only with this rider.')}catch{globalThis.prompt('Copy this Square checkout link for the rider:',result.url)}}
  else if(result.status==='paid_in_full')notify('Verified payment recorded.');
  else if(result.status==='recovered')notify('Checkout recovered. Open it again to copy the verified link.');
  else notify('Payment pending or requires review. Do not create a second payment.');
  return;
 }
 if(v.status!=='balance_due'||v.reviewRequired||!Number.isSafeInteger(v.recordedOutstandingCents)||v.recordedOutstandingCents<=0){notify('Payment requires review. No collection action was taken.');return}
 const amount=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v.recordedOutstandingCents/100);
 const label={cash:'cash',cash_app:'Cash App',venmo:'Venmo'}[v.paymentMethod];
 if(!label||!confirm('Confirm you actually received '+amount+' via '+label+' for this ride.'))return;
 await client.settle(id,v,true);notify('Payment recorded.');
}

