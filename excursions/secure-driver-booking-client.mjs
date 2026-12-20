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
  async update(bookingId,status){
   const revision=revisions.get(bookingId);
   if(!id(bookingId)||!statuses.has(status)||status==='REQUESTED'||!Number.isSafeInteger(revision))throw Error('Refresh booking before editing');
   const key=JSON.stringify([bookingId,revision,status]);let c=commands.get(key);
   if(!c){c={id:bookingId,revision,commandId:randomId()};commands.set(key,c)}
   const b=await json(path+'?id='+encodeURIComponent(bookingId),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,expectedRevision:revision,commandId:c.commandId})});
   if(b?.ok!==true||!Number.isSafeInteger(b.revision)||b.revision<revision)throw Error('Dispatch update unconfirmed');
   refreshSequence++;revisions.set(bookingId,b.revision);commands.delete(key);return b;
  }
 });
}

