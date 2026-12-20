// Authenticated production profile route; no caller-selected identity.
import {createOwnedProfileReadHost} from './owned-profile-read.mjs';
import {validateOwnedProfilePatch} from './owned-profile-patch.mjs';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export function createProductionProfileHost({origin,sessions,profileStore,isReady}){
 const read=createOwnedProfileReadHost({origin,sessions,profileStore,isReady});
 if(typeof profileStore.update!=='function')throw Error('Profile update unavailable');
 return async(req,env)=>{
  if(req.method==='GET')return read(req,env);
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==origin||u.pathname!=='/secure-rider/profile'||u.search||req.headers.get('Origin')!==origin||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'not found'},404);
  if(req.method!=='PATCH')return json({error:'method not allowed'},405);
  let actor;try{actor=await sessions.authenticate(req)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||typeof actor.id!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(actor.id))return json({error:'unauthorized'},401);
  if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json')return json({error:'invalid request'},415);
  let patch;try{
   const reader=req.body?.getReader();if(!reader)throw Error('Missing body');
   const decoder=new TextDecoder('utf-8',{fatal:true});let body='',size=0;
   while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();throw Error('Too large')}body+=decoder.decode(value,{stream:true});}
   body+=decoder.decode();patch=validateOwnedProfilePatch(JSON.parse(body));
  }catch{return json({error:'invalid profile update'},400)}
  try{await profileStore.update(actor.id,patch);return json({ok:true})}catch{return json({error:'profile unavailable'},503)}
 };
}
