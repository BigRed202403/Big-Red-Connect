// No mutation, no call, no SMS, no credential exposure.
const days=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
export async function readQuoPreflight({enabled=false,inboxId,apiKey,fetcher}={}){
 if(!enabled)return {status:'disabled'};
 if(!/^PN[A-Za-z0-9_-]+$/.test(inboxId??'')||typeof apiKey!=='string'||!apiKey||typeof fetcher!=='function')return {status:'unavailable'};
 try{
  const res=await fetcher('https://api.quo.com/phone-numbers/'+inboxId+'?include=businessHours',{method:'GET',headers:{Authorization:apiKey,'Quo-Api-Version':'2026-03-30'},redirect:'manual'});
  if(!res.ok)return {status:'unavailable',httpStatus:res.status};
  const data=(await res.json()).data, hours=data?.businessHours;
  if(data?.id!==inboxId||typeof hours?.enabled!=='boolean'||typeof hours?.timezone!=='string'||!hours?.schedule||!days.every(d=>Object.hasOwn(hours.schedule,d)))return {status:'unverified'};
  return {status:'verified',businessHoursEnabled:hours.enabled,timezone:hours.timezone,closedDays:days.filter(d=>hours.schedule[d]===null).length};
 }catch{return {status:'unavailable'}}
}
export async function handleSonaPreflight({request,identity,env}){
 if(new URL(request.url).pathname!=='/secure-admin/sona-preflight')return null;
 const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private'}});
 if(env.BRC_SONA_PREFLIGHT_ENABLED!=='true'||request.method!=='GET'||new URL(request.url).search||!identity?.email||identity.service_token_id||identity.service_token_name||identity.service_token_status===true)return json({status:'not-found'},404);
 try{const r=await env.SONA_AVAILABILITY_RPC.preflight();return json({status:r?.status==='verified'?'verified':r?.status==='unverified'?'unverified':'unavailable',...(r?.status==='verified'?{businessHoursEnabled:r.businessHoursEnabled,timezone:r.timezone,closedDays:r.closedDays,...(['verified','unverified','unavailable'].includes(r.returningSchema)?{returningSchema:r.returningSchema,returningEnabled:r.returningEnabled===true}:{})}:{})},r?.status==='verified'?200:503)}catch{return json({status:'unavailable'},503)}
}
