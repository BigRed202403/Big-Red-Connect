// Session-owned profile read boundary. No public lookup or caller-selected ID.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export function createOwnedProfileReadHost({origin,sessions,profileStore,isReady}={}){
 if(typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||typeof sessions?.authenticate!=='function'||typeof profileStore?.get!=='function'||typeof isReady!=='function')throw Error('Profile boundary unavailable');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==origin||u.pathname!=='/secure-rider/profile'||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site'||(req.headers.has('Origin')&&req.headers.get('Origin')!==origin))return json({error:'not found'},404);
  if(req.method!=='GET')return json({error:'method not allowed'},405);
  let actor;try{actor=await sessions.authenticate(req)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||typeof actor.id!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(actor.id))return json({error:'unauthorized'},401);
  try{
   const raw=await profileStore.get('profile:'+actor.id);
   if(typeof raw!=='string'||raw.length>32768)return json({error:'profile unavailable'},404);
   const p=JSON.parse(raw);
   if(p?.riderId!==actor.id||!normalizeRiderPhone(p.phone))return json({error:'profile unavailable'},404);
   const result={riderId:actor.id};
   for(const field of ['name','phone','homeAddress','gateCode','notes'])result[field]=typeof p[field]==='string'?p[field]:'';
   if(typeof p.notifyPref==='string'||typeof p.notifyPref==='boolean')result.notifyPref=p.notifyPref;
   return json(result);
  }catch{return json({error:'profile unavailable'},503)}
 };
}
