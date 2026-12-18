import {dispatchCommand} from './bookings-adapter.mjs';
// Isolated driver command gateway. No public rider routes or payment claims.
// authenticate and resolveInput must be supplied by trusted server-side services.
const allowed=new Set(['approve','confirm','start','extend','finish','settle','cancel','expire','standard_reserve','standard_start','standard_finish','standard_cancel']);
const validId=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export function createDriverGateway({authenticate,resolveInput,dispatch=dispatchCommand}={}){
 if(typeof authenticate!=='function'||typeof resolveInput!=='function')throw new Error('trusted services required');
 return async function(request,env){
  if(new URL(request.url).pathname!=='/internal/excursions/command')return json({ok:false,error:'not found'},404);
  if(request.method!=='POST')return json({ok:false,error:'method not allowed'},405);
  let actor;
  try{actor=await authenticate(request,env)}catch{return json({ok:false,error:'unauthorized'},401)}
  if(!actor||!validId(actor.id)||!['driver','admin'].includes(actor.role))return json({ok:false,error:'unauthorized'},401);
  let body;
  try{const raw=await request.text();if(raw.length>8192)return json({ok:false,error:'request too large'},413);body=JSON.parse(raw)}catch{return json({ok:false,error:'invalid request'},400)}
  if(!body||!allowed.has(body.action)||!validId(body.id)||!validId(body.commandId)||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)return json({ok:false,error:'invalid command'},400);
  try{
   // Never forward body.input, payment flags, routing estimates or timestamps.
   // The resolver must authorize this booking and load verified server records.
   const trusted=await resolveInput({actor,action:body.action,id:body.id,env});
   if(!trusted||trusted.authorized!==true)return json({ok:false,error:'forbidden'},403);
   const result=await dispatch(env,{id:body.id,action:body.action,commandId:body.commandId,expectedRevision:body.expectedRevision,input:trusted.input||{}});
   return json(result,200);
  }catch(e){return json({ok:false,error:e.status===409?'dispatch conflict':'command unavailable'},e.status===409?409:503)}
 };
}
