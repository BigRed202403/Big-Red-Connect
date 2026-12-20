import {normalizeRiderPhone} from './verified-phone-login.mjs';
const validId=id=>typeof id==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(id);
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store, private'}});
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
// Private KV binding only. Never fetch the public profile endpoint or use its
// legacy phone-to-ID index as proof. Do not bind until legacy writes are fenced.
export function createCanonicalProfileReader({profileStore}={}){
 if(typeof profileStore?.get!=='function')throw Error('Canonical profile binding required');
 return async riderId=>{
  if(!validId(riderId))return null;
  const raw=await profileStore.get('profile:'+riderId);
  if(typeof raw!=='string'||raw.length>32768)return null;
  let p;try{p=JSON.parse(raw)}catch{return null}
  if(p?.riderId!==riderId)return null;
  const phone=normalizeRiderPhone(p.phone);
  if(!phone)return null;
  return {riderId,phone};
 };
}
// Read-only permanent Rider Hub identity endpoint. No caller-selected rider ID,
// phone, home address, gate code or notes; all other profile functions remain
// disabled until verified session-owned editing is ready.
export function createOwnedRiderIdentityHost({origin,sessions}={}){
 if(typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||typeof sessions?.authenticate!=='function')throw Error('Guarded session required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED!=='true'||env.EXCURSION_LEGACY_PROFILE_FENCED!=='true'||env.EXCURSION_REVIEWED_IDENTITY_READY!=='true'||env.EXCURSION_QUO_INBOUND_ENABLED!=='true'||u.origin!==origin||u.pathname!=='/secure-rider/identity'||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site')return hidden();
  if(req.method!=='GET')return json({error:'method not allowed'},405);
  let actor;try{actor=await sessions.authenticate(req)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!validId(actor.id))return json({error:'unauthorized'},401);
  return json({riderId:actor.id});
 };
}
