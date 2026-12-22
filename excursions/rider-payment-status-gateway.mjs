import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
// Read-only rider receipt endpoint. The host must supply authenticated session
// identity and authoritative booking ownership (not browser claims or public KV).
const valid=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const fields=['bookingId','revision','rideKind','status','paymentMethod','finalFareCents','receivedCents','refundedCents','balanceDueCents','reservationDueCents','refundDueCents','receiptAvailable'];
export function createRiderPaymentStatusGateway({authenticate,loadContext}={}){
 if(typeof authenticate!=='function'||typeof loadContext!=='function')throw Error('Trusted services required');
 return async(request,env)=>{
  const url=new URL(request.url);
  if(url.pathname!=='/internal/rider/payment')return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  let actor;try{actor=await authenticate(request,env)}catch{return json({error:'unauthorized'},401)}
  if(!valid(actor?.id)||actor.role!=='rider')return json({error:'unauthorized'},401);
  const id=url.searchParams.get('id');
  if(!valid(id)||url.searchParams.getAll('id').length!==1||[...url.searchParams.keys()].some(k=>k!=='id'))return json({error:'invalid booking'},400);
  try{
   const context=await loadContext(id,env);
   if(context?.booking?.id!==id||context.riderId!==actor.id)return json({error:'not found'},404);
   const internal=new URL('https://coordinator.internal/rider-payment');internal.searchParams.set('id',id);
   const res=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).fetch(new Request(internal));
   if(res.status===404)return json({error:'not found'},404);
   if(!res.ok)throw Error('Unavailable');
   const v=await res.json();
   if(v?.bookingId!==id||!Number.isSafeInteger(v.revision)||v.revision<0||typeof v.receiptAvailable!=='boolean'||fields.some(k=>!Object.hasOwn(v,k)))throw Error('Invalid view');
   return json(Object.fromEntries([...fields,...['tipCents','reservationPaidCents'].filter(k=>Number.isSafeInteger(v[k])&&v[k]>=0),...(typeof v.sharedCheckoutAvailable==='boolean'?['sharedCheckoutAvailable']:[])].map(k=>[k,v[k]])),200);
  }catch{return json({error:'service unavailable'},503)}
 };
}

