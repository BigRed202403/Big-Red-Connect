import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
const id=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const whole=x=>Number.isSafeInteger(x)&&x>=0;
export function createStandardSettlementGateway({authenticate,authorize,resolveReceipt}={}){
 if([authenticate,authorize,resolveReceipt].some(x=>typeof x!=='function'))throw Error('Trusted services required');
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 return async(request,env)=>{
  if(new URL(request.url).pathname!=='/internal/driver/standard-settlement')return json({error:'not found'},404);
  if(request.method!=='POST')return json({error:'method not allowed'},405);
  let actor;try{actor=await authenticate(request,env)}catch{return json({error:'unauthorized'},401)}
  // Host authentication must verify session and CSRF for this write.
  if(!id(actor?.id))return json({error:'unauthorized'},401);
  if(!['driver','admin'].includes(actor.role))return json({error:'forbidden'},403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'invalid request'},400);
  let b;try{const reader=request.body.getReader();let n=0,raw='';const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4096){await reader.cancel();return json({error:'request too large'},413)}raw+=decoder.decode(value,{stream:true})}b=JSON.parse(raw+decoder.decode())}catch{return json({error:'invalid request'},400)}
  if(!b||!id(b.id)||!whole(b.expectedRevision)||!['verify_square','record_received'].includes(b.action)||Object.keys(b).some(k=>!['id','expectedRevision','action'].includes(k)))return json({error:'invalid request'},400);
  try{
   if(await authorize({actor,id:b.id,env})!==true)return json({error:'not found'},404);
   // Trusted receipt resolver must independently establish actual receipt of funds.
   // No charge, amount, payment reference or verification flag accepted from browser.
   const r=await resolveReceipt({actor,id:b.id,action:b.action,expectedRevision:b.expectedRevision,env});
   if(r?.verified!==true||r.bookingId!==b.id||!id(r.reference)||!whole(r.amountCents)||r.amountCents===0||(b.action==='verify_square'?r.method!=='square':!['cash','cash_app','venmo'].includes(r.method)))return json({error:'receipt not verified'},409);
   const payload={bookingId:b.id,expectedRevision:b.expectedRevision,reference:r.reference,method:r.method,amountCents:r.amountCents,confirmedBy:actor.id};
   const res=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).fetch(new Request('https://coordinator.internal/standard-settlement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}));
   if(res.status===409)return json({error:'settlement requires review'},409);
   if(!res.ok)throw Error('Unavailable');
   const v=await res.json();if(v.ok!==true||!whole(v.revision))throw Error('Invalid response');
   return json({ok:true,revision:v.revision},200);
  }catch{return json({error:'service unavailable'},503)}
 };
}
