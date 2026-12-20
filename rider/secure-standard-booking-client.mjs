// Same-origin, cookie-authenticated standard booking client. Never forwards rider identity.
const goodId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id);
const path='/secure-rider/bookings';
const point=p=>({address:p?.address,name:p?.name??null,placeId:p?.placeId??null,lat:p?.lat??null,lng:p?.lng??null});
export function standardBookingDraft(payload){
 if(!payload||typeof payload!=='object')throw Error('Invalid request');
 return {pickup:{...point(payload.pickup),gate:payload.pickup?.gate??''},dropoff:point(payload.dropoff),
  stops:(payload.stops||[]).map(point),scheduledFor:payload.scheduledFor,
  passengers:payload.rider?.partySize,luggageCount:payload.metadata?.luggageCount??0,
  planBy:payload.metadata?.planBy||'pickup',paymentMethod:payload.pricing?.paymentMethod,estimatedFare:payload.pricing?.estimate};
}
export function createSecureStandardBookingClient({request=globalThis.fetch,newId=()=>crypto.randomUUID()}={}){
 let previousDraft=null,previousId=null;
 const call=(method,url,body)=>request(url,{method,credentials:'same-origin',cache:'no-store',redirect:'error',...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
 const byId=id=>{if(!goodId(id))throw Error('Invalid booking ID');return path+'?id='+encodeURIComponent(id)};
 const parse=async res=>{if(!res.ok){const e=Error('Booking unavailable');e.status=res.status;throw e;}return res.json()};
 return Object.freeze({
  readResponse:id=>call('GET',byId(id)),
  async read(id){const res=await call('GET',byId(id));if(res.status===404)return null;const record=await parse(res);if(record?.id!==id)throw Error('Invalid booking');return record;},
  async list(){const records=await parse(await call('GET',path));if(!Array.isArray(records)||records.some(r=>!goodId(r?.id)))throw Error('Invalid bookings');return records;},
  async cancel(id){return parse(await call('POST',byId(id),{action:'cancel'}));},
  createResponse(payload){
   const draft=standardBookingDraft(payload),encoded=JSON.stringify(draft);
   if(encoded!==previousDraft){previousDraft=encoded;previousId=newId();}
   if(!goodId(previousId))throw Error('Invalid request ID');
   return call('POST',path,{requestId:previousId,draft});
  }
 });
}
