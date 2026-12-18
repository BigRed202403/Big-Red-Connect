import {CONSENT_VERSION} from './payment-consent.mjs';
// Not mounted in production. All injected services must be server-side trusted.
// authorizeRequest must verify session and CSRF/origin as applicable.
// submitReservation must recheck eligibility under the authoritative coordinator
// and persist the attempt before any provider mutation.
const valid=(x,max=200)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export function createRiderPaymentGateway({authorizeRequest,loadContext,submitReservation,now=Date.now}={}){
 if(![authorizeRequest,loadContext,submitReservation].every(x=>typeof x==='function'))throw Error('Trusted payment services required');
 return async (request,env)=>{
  if(new URL(request.url).pathname!=='/internal/excursions/reservation-payment')return json({ok:false,error:'not found'},404);
  if(request.method!=='POST')return json({ok:false,error:'method not allowed'},405);
  let actor;
  try{actor=await authorizeRequest(request,env)}catch{return json({ok:false,error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!valid(actor.id))return json({ok:false,error:'unauthorized'},401);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return json({ok:false,error:'JSON required'},415);
  let body;
  try{
   const reader=request.body?.getReader();if(!reader)throw Error('Missing body');
   const decoder=new TextDecoder();let raw='',size=0;
   for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return json({ok:false,error:'request too large'},413)}raw+=decoder.decode(value,{stream:true})}
   raw+=decoder.decode();body=JSON.parse(raw);
  }catch{return json({ok:false,error:'invalid request'},400)}
  if(!body||!valid(body.bookingId)||!valid(body.sourceToken,4096)||body.consentVersion!==CONSENT_VERSION||body.explicitConsent!==true)return json({ok:false,error:'invalid payment request'},400);
  try{
   const context=await loadContext(body.bookingId,env),b=context?.booking,t=now();
   if(!b||b.id!==body.bookingId||context.riderId!==actor.id)return json({ok:false,error:'not found'},404);
   if(b.kind==='standard'||b.status!=='awaiting_payment'||b.driverApproved!==true||!Number.isSafeInteger(b.holdExpiresMs)||!Number.isSafeInteger(t)||t>=b.holdExpiresMs||b.paidCents!==0)return json({ok:false,error:'reservation unavailable'},409);
   // Only these fields are forwarded. Client amounts, identity, provider IDs and
   // claimed payment outcomes are ignored. Never log or persist sourceToken.
   const result=await submitReservation({bookingId:b.id,riderId:actor.id,sourceToken:body.sourceToken,consentVersion:CONSENT_VERSION,explicitConsent:true},env);
   return result?.confirmed===true?json({ok:true,confirmed:true},200):json({ok:true,confirmed:false,status:'pending_review'},202);
  }catch{return json({ok:false,confirmed:false,error:'Payment outcome uncertain; check reservation status before retrying'},503)}
 };
}
