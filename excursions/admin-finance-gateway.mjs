import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
// Admin-only read gateway. The host Worker must supply verified session authentication.
// The Durable Object binding is private; never expose its internal URL to browsers.
export function createAdminFinanceGateway({authenticate}={}){
 if(typeof authenticate!=='function')throw Error('Trusted authentication required');
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 return async(request,env)=>{
  const url=new URL(request.url);
  if(url.pathname!=='/internal/admin/finance')return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  let actor;
  try{actor=await authenticate(request,env)}catch{return json({error:'unauthorized'},401)}
  if(typeof actor?.id!=='string'||!actor.id.trim())return json({error:'unauthorized'},401);
  if(actor.role!=='admin')return json({error:'forbidden'},403);
  const after=url.searchParams.get('after')??'',raw=url.searchParams.get('limit')??'25';
  if(after.length>200||!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100||
    [...url.searchParams.keys()].some(k=>!['after','limit'].includes(k))||
    ['after','limit'].some(k=>url.searchParams.getAll(k).length>1))return json({error:'invalid page'},400);
  try{
   const stub=env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY);
   const internal=new URL('https://coordinator.internal/finance');
   internal.searchParams.set('after',after);internal.searchParams.set('limit',raw);
   const response=await stub.fetch(new Request(internal,{method:'GET'}));
   if(!response.ok)throw Error('Unavailable');
   const data=await response.json();
   if(!Array.isArray(data.items)||!data.pageTotals||data.items.length>Number(raw))throw Error('Invalid response');
   return json(data,200);
  }catch{return json({error:'service unavailable'},503)}
 };
}
