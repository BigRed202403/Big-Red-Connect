import {quote} from './domain.mjs';
// Explicit allowlists for presentation; never expose internal payment references,
// command history, credentials, or unrelated booking information.
export function excursionView(record,revision,nowMs){
 if(!record||record.kind==='standard')return null;
 const {id,status,pickupMs,durationMinutes,minimum,passengers,paidCents,pickupFeeCents}=record;
 const itinerary={type:record.itinerary.type,pickup:record.itinerary.pickup,dropoff:record.itinerary.dropoff,description:record.itinerary.description,...(typeof record.itinerary.venueLabel==="string"?{venueLabel:record.itinerary.venueLabel}:{})};
 const estimate=quote({elapsedMs:durationMinutes*60000,minimum,paidCents,pickupFeeCents});
 const elapsedMs=record.startMs==null?0:Math.max(0,(record.endMs??nowMs)-record.startMs);
 const accrued=status==='active'?quote({elapsedMs,minimum,paidCents,pickupFeeCents}):null;
 const receipt=record.finalFare?Object.fromEntries(['billableMinutes','hourlyFareCents','totalCents','paidCents','balanceCents','overpaymentCents'].map(k=>[k,record.finalFare[k]])):null;
 return {id,revision,status,pickupMs,durationMinutes,minimum,passengers,itinerary,paidCents,pickupFeeCents,estimate,elapsedMs,accrued,receipt,driverPresentMs:record.driverPresentMs??null,holdExpiresMs:record.holdExpiresMs??null,refundDueCents:record.refundDueCents??0,refundStatus:record.refundStatus??null};
}
// Authentication and ownership must be resolved by trusted server adapters.
export function createBookingViewGateway({authenticate,authorize,readBooking}={}){
 if([authenticate,authorize,readBooking].some(x=>typeof x!=='function'))throw new Error('trusted services required');
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 return async (request,env)=>{
  const url=new URL(request.url);
  if(url.pathname!=='/internal/excursions/view')return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  let actor;try{actor=await authenticate(request,env)}catch{return json({error:'unauthorized'},401)}
  if(!actor||typeof actor.id!=='string'||!actor.id||!['driver','admin','rider'].includes(actor.role))return json({error:'unauthorized'},401);
  const id=url.searchParams.get('id');
  if(!id||id.length>200)return json({error:'invalid id'},400);
  try{
   if(await authorize({actor,id,env})!==true)return json({error:'not found'},404);
   const row=await readBooking({id,env});
   if(!row||row.booking?.id!==id)return json({error:'not found'},404);
   const view=excursionView(row.booking,row.revision,Date.now());
   return view?json(view,200):json({error:'not found'},404);
  }catch{return json({error:'service unavailable'},503)}
 };
}

