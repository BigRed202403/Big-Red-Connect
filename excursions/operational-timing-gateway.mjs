// Integration seam for the permanent authenticated Command Center. Not mounted.
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
const validId=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=200;
const actions=new Set(['arrive','start','finish','no_show']);
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function createOperationalTimingGateway({origin,path='/internal/excursions/timing',authenticate,authorize,dispatch}={}){
 if(!['/internal/excursions/timing','/secure-admin/excursions/timing'].includes(path)||typeof origin!=='string'||new URL(origin).origin!==origin||!origin.startsWith('https://')||[authenticate,authorize,dispatch].some(fn=>typeof fn!=='function'))throw Error('Trusted timing services required');
 return async (request,env)=>{
  const u=new URL(request.url);
  if(u.origin!==origin||u.pathname!==path||u.search)return json({error:'not found'},404);
  if(request.method!=='POST')return json({error:'method not allowed'},405);
  if(request.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;
  try{actor=await authenticate(request,env)}catch{return json({error:'unauthorized'},401)}
  if(!validId(actor?.id)||!['owner','admin','driver'].includes(actor.role))return json({error:'unauthorized'},401);
  let command;
  try{
   if(request.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!request.body)throw Error();
   const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let raw='',bytes=0;
   try{while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>1024){await reader.cancel();throw Error()}raw+=decoder.decode(value,{stream:true})}raw+=decoder.decode()}finally{reader.releaseLock()}
   command=JSON.parse(raw);
   if(!command||Object.keys(command).length!==4||!actions.has(command.action)||!validId(command.id)||!validId(command.commandId)||!Number.isSafeInteger(command.expectedRevision)||command.expectedRevision<0)throw Error();
  }catch{return json({error:'invalid command'},400)}
  try{
   if(await authorize({actor,id:command.id,action:command.action,env})!==true)return json({error:'not found'},404);
   // Only the coordinator reads its server clock, never the browser or this gateway.
   const result=await dispatch(env,{id:command.id,action:command.action,commandId:command.commandId,expectedRevision:command.expectedRevision},{id:actor.id,role:actor.role});
   if(result?.ok!==true)return json({error:'timing action unavailable'},409);
   return json({ok:true,revision:result.revision},200);
  }catch{return json({error:'timing service unavailable'},503)}
 };
}
// Private DO RPC: only call after the host has verified operator and booking permissions.
export async function dispatchOperationalTiming(env,command,actor){
 return env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).executeOperationalTiming(command,actor);
}
