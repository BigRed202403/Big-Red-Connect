import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
export function createDriverPaymentGateway({authenticate,authorize}={}){
 if(typeof authenticate!=='function'||typeof authorize!=='function')throw Error('Trusted services required');
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 return async(request,env)=>{
  const url=new URL(request.url);
  if(url.pathname!=='/internal/driver/payment')return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  let actor;try{actor=await authenticate(request,env)}catch{return json({error:'unauthorized'},401)}
  if(typeof actor?.id!=='string'||!actor.id.trim())return json({error:'unauthorized'},401);
  if(!['driver','admin'].includes(actor.role))return json({error:'forbidden'},403);
  const id=url.searchParams.get('id');
  if(!id?.trim()||id.length>200||url.searchParams.getAll('id').length!==1||[...url.searchParams.keys()].some(k=>k!=='id'))return json({error:'invalid booking'},400);
  try{
   if(await authorize({actor,id,env})!==true)return json({error:'not found'},404);
   const internal=new URL('https://coordinator.internal/driver-payment');internal.searchParams.set('id',id);
   const res=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).fetch(new Request(internal));
   if(res.status===404)return json({error:'not found'},404);
   if(!res.ok)throw Error('Unavailable');
   const v=await res.json();if(v.bookingId!==id)throw Error('Invalid booking');
   return json(v,200);
  }catch{return json({error:'service unavailable'},503)}
 };
}
