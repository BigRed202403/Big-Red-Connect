import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
// No charge initiation: Square action applies an already verified provider payment.
// Alternate tender requires explicit operator confirmation and trusted receipt resolution.
export function createDriverSettlementGateway({authenticate,authorize,resolveReceipt,settle}={}){
 if([authenticate,authorize,resolveReceipt,settle].some(x=>typeof x!=='function'))throw Error('Trusted services required');
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 const id=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
 return async(request,env)=>{
  if(new URL(request.url).pathname!=='/internal/driver/settlement')return json({error:'not found'},404);
  if(request.method!=='POST')return json({error:'method not allowed'},405);
  let actor;try{actor=await authenticate(request,env)}catch{return json({error:'unauthorized'},401)}
  if(!id(actor?.id))return json({error:'unauthorized'},401);
  if(!['driver','admin'].includes(actor.role))return json({error:'forbidden'},403);
  // Authentication adapter must verify CSRF for this write request.
  if(actor.csrfVerified!==true)return json({error:'forbidden'},403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'invalid request'},400);
  let body;
  try{
   const reader=request.body.getReader(),decoder=new TextDecoder();let raw='',size=0;
   while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return json({error:'request too large'},413)}raw+=decoder.decode(value,{stream:true})}
   body=JSON.parse(raw+decoder.decode());
  }catch{return json({error:'invalid request'},400)}
  if(!body||!id(body.id)||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||!['verify_square','record_received'].includes(body.action)||Object.keys(body).some(k=>!['id','expectedRevision','action','confirmedReceived'].includes(k))||(body.action==='record_received'&&body.confirmedReceived!==true))return json({error:'invalid action'},400);
  try{
   if(await authorize({actor,id:body.id,env})!==true)return json({error:'not found'},404);
   const receipt=await resolveReceipt({actor,id:body.id,action:body.action,expectedRevision:body.expectedRevision,confirmedReceived:body.confirmedReceived===true,env});
   if(!receipt||receipt.verified!==true||receipt.bookingId!==body.id||!['standard','excursion'].includes(receipt.rideKind)||!id(receipt.reference)||!Number.isSafeInteger(receipt.amountCents)||receipt.amountCents<=0||
     (body.action==='verify_square'?receipt.method!=='square':!['cash','cash_app','venmo'].includes(receipt.method)))return json({error:'receipt not verified'},409);
   const result=await settle({rideKind:receipt.rideKind,bookingId:body.id,expectedRevision:body.expectedRevision,reference:receipt.reference,method:receipt.method,amountCents:receipt.amountCents,confirmedBy:actor.id},env);
   if(result?.ok!==true||!Number.isSafeInteger(result.revision))return json({error:'settlement requires review'},409);
   return json({ok:true,revision:result.revision},200);
  }catch{return json({error:'settlement requires review'},409)}
 };
}

export async function settleThroughCoordinator(input,env){
 const response=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).fetch(new Request('https://coordinator.internal/'+(input.rideKind==='excursion'?'excursion-settlement':'standard-settlement'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}));
 if(!response.ok)throw Error('Settlement requires review');
 return response.json();
}

export async function resolveReceiptThroughCoordinator({actor,id,action,expectedRevision,confirmedReceived,env}){
 const response=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).fetch(new Request('https://coordinator.internal/settlement-receipt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId:id,action,expectedRevision,actor:{id:actor.id,role:actor.role,csrfVerified:actor.csrfVerified===true,confirmedReceived:confirmedReceived===true}})}));
 if(!response.ok)return null;
 return response.json();
}
