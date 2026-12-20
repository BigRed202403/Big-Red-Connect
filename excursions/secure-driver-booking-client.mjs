// Command Center adapter. Activate only via trusted page release; failed calls
// never fall back to public/legacy dispatch endpoints.
const path='/secure-admin/standard-bookings';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const statuses=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const closed=new Set(['COMPLETED','CANCELLED','DECLINED']);
export function createSecureDriverBookingClient({fetcher=fetch,randomId=()=>crypto.randomUUID()}={}){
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
  async manual(input){
   const r=await fetcher(path+'/manual',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
   const result=await r.json();if(r.status===409&&result?.status==='quote_changed')return result;
   if(!r.ok||!['quote','requested'].includes(result?.status))throw Error('Manual dispatch unavailable');
   return result;
  },
  async payment(bookingId){
   if(!id(bookingId))throw Error("Invalid booking");const v=await json("/secure-admin/driver/payment?id="+encodeURIComponent(bookingId));if(v?.bookingId!==bookingId||v.rideKind!=="standard"||!Number.isSafeInteger(v.revision))throw Error("Payment review unavailable");return v;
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
   const b=await json(path+'?id='+encodeURIComponent(bookingId),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,expectedRevision:revision,commandId:c.commandId,...(paymentMethod?{paymentMethod}:{})})});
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
export async function reviewDriverSettlement(client,id,{confirm=globalThis.confirm,notify=globalThis.alert}={}){
 const v=await client.payment(id);
 if(v.status==='paid'){notify('Payment already recorded.');return}
 if(v.paymentMethod==='square'&&['balance_due','review_required'].includes(v.status)){
  if(!confirm('Verify an already recorded Square payment? This action does not charge a card.'))return;
  await client.settle(id,v);notify('Verified payment recorded.');return;
 }
 if(v.status!=='balance_due'||v.reviewRequired||!Number.isSafeInteger(v.recordedOutstandingCents)||v.recordedOutstandingCents<=0){notify('Payment requires review. No collection action was taken.');return}
 const amount=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v.recordedOutstandingCents/100);
 const label={cash:'cash',cash_app:'Cash App',venmo:'Venmo'}[v.paymentMethod];
 if(!label||!confirm('Confirm you actually received '+amount+' via '+label+' for this ride.'))return;
 await client.settle(id,v,true);notify('Payment recorded.');
}
