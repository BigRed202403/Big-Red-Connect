// Call only after existing Cloudflare Access owner authentication.
export async function handleSonaReservation({request,identity,env}){
 if(new URL(request.url).pathname!=='/secure-admin/sona-reservation')return null;
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private'}});
 if(env.BRC_SONA_SYNC_ENABLED!=='true'||env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true'||!identity?.email||identity.service_token_id||identity.service_token_name||identity.service_token_status===true)return json({error:'not found'},404);
 if(request.method==='GET'){
  if(new URL(request.url).search)return json({error:'invalid request'},400);
  try{const rows=await env.SONA_AVAILABILITY_RPC.listReservations();if(!Array.isArray(rows)||rows.length>100)throw Error();const reservations=rows.map(r=>{if(typeof r.bookingId!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(r.bookingId)||!['standard','excursion'].includes(r.kind)||!Number.isSafeInteger(r.startsAt)||!Number.isSafeInteger(r.endsAt)||r.endsAt<=r.startsAt)throw Error();return {bookingId:r.bookingId,kind:r.kind,startsAt:r.startsAt,endsAt:r.endsAt}});return json({reservations},200)}catch{return json({status:'unavailable'},503)}
 }
 if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||request.headers.get('Content-Type')?.split(';')[0]!=='application/json')return json({error:'invalid request'},400);
 try{
  const reader=request.body?.getReader();if(!reader)return json({error:'invalid request'},400);
  let len=0,str='';const decoder=new TextDecoder();
  try{while(true){const {done,value}=await reader.read();if(done)break;len+=value.length;if(len>1024){await reader.cancel();return json({error:'invalid request'},400)}str+=decoder.decode(value,{stream:true})}str+=decoder.decode()}finally{reader.releaseLock()}
  const b=JSON.parse(str);
  if(!b||Object.keys(b).length!==1||!Object.hasOwn(b,'bookingId')||!(b.bookingId===null||(typeof b.bookingId==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(b.bookingId))))return json({error:'invalid request'},400);
  const r=await env.SONA_AVAILABILITY_RPC.approveReservation(b.bookingId);
  const status=r?.status;
  if(!['updated','unchanged','dry-run','retry-pending','not-approved'].includes(status))return json({status:'unavailable'},503);
  return json({status},status==='not-approved'?409:200);
 }catch{return json({status:'unavailable'},503)}
}
