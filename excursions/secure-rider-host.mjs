import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
const fields=['bookingId','revision','rideKind','status','paymentMethod','finalFareCents','receivedCents','refundedCents','balanceDueCents','reservationDueCents','refundDueCents','receiptAvailable'];
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
// Isolated read-only route. Do not mount until identity provider, private
// bindings and same-origin hosting have been verified in staging.
export function createSecureRiderHost({sessions,origin}={}){
 if(typeof sessions?.authenticate!=='function'||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('Trusted session service required');
 return async(request,env)=>{
  const u=new URL(request.url);
  if(u.origin!==origin||u.pathname!=='/secure-rider/payment'||env?.EXCURSION_RIDER_ENABLED!=='true')return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  let actor;try{actor=await sessions.authenticate(request)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||typeof actor.id!=='string'||!actor.id.trim()||actor.id.length>200)return json({error:'unauthorized'},401);
  const id=u.searchParams.get('id');
  if(!id?.trim()||id.length>200||u.searchParams.getAll('id').length!==1||[...u.searchParams.keys()].some(k=>k!=='id'))return json({error:'invalid booking'},400);
  try{
   const res=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).fetch('https://coordinator.internal/owned-rider-payment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,actor:{id:actor.id,role:'rider'}})});
   if(res.status===404)return json({error:'not found'},404);
   if(!res.ok)throw Error('Unavailable');
   const v=await res.json();
   if(v?.bookingId!==id||!Number.isSafeInteger(v.revision)||v.revision<0||typeof v.receiptAvailable!=='boolean'||fields.some(k=>!Object.hasOwn(v,k)))throw Error('Invalid view');
   const result=Object.fromEntries([...fields,...['tipCents','reservationPaidCents'].filter(k=>Number.isSafeInteger(v[k])&&v[k]>=0),...(typeof v.sharedCheckoutAvailable==='boolean'?['sharedCheckoutAvailable']:[])].map(k=>[k,v[k]]));
   if(v.alternatePayment){
    const p=v.alternatePayment;
    if(!['approved','review_required'].includes(p.state)||!['reservation','balance'].includes(p.purpose)||!['cash','cash_app','venmo'].includes(p.method)||!Number.isSafeInteger(p.amountCents)||p.amountCents<=0||!Number.isSafeInteger(p.expiresMs)||!Number.isSafeInteger(p.revision))throw Error('Invalid alternate approval');
    result.alternatePayment={state:p.state,purpose:p.purpose,method:p.method,amountCents:p.amountCents,expiresMs:p.expiresMs,revision:p.revision,...(p.state==='approved'&&p.method!=='cash'&&typeof p.url==='string'?{url:p.url}:{})};
   }
   return json(result,200);
  }catch{return json({error:'service unavailable'},503)}
 };
}
