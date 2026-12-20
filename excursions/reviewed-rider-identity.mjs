// Private reviewed identity registry. Store only a keyed phone digest and
// canonical existing rider ID. Not an automatic migration of the legacy index.
// No public route, arbitrary profile creation, or automatic phone reassignment.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validRider=x=>typeof x==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(x);
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const encode=s=>new TextEncoder().encode(s);
export class ReviewedRiderIdentityRegistry {
 constructor(ctx){
  this.storage=ctx.storage;this.sql=ctx.storage.sql;
  this.sql.exec("CREATE TABLE IF NOT EXISTS reviewed_rider_identities (phone_key TEXT PRIMARY KEY, rider_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL)");
  this.sql.exec("CREATE TABLE IF NOT EXISTS reviewed_rider_conflicts (kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,value))");
 }
 async fetch(){return new Response('Not found',{status:404})}
 // Private RPC only; caller must authenticate the operator, independently
 // verify contact ownership, and check the existing canonical profile.
 async approve(phoneKey,riderId){
  if(!hash(phoneKey)||!validRider(riderId))throw Error('Identity unavailable');
  return this.storage.transactionSync(()=>{
   if(this.sql.exec("SELECT value FROM reviewed_rider_conflicts WHERE (kind=\'phone\' AND value=?) OR (kind=\'rider\' AND value=?)",phoneKey,riderId).toArray().length)return {status:'review_required'};
   const phone=this.sql.exec("SELECT * FROM reviewed_rider_identities WHERE phone_key=?",phoneKey).toArray()[0];
   const rider=this.sql.exec("SELECT * FROM reviewed_rider_identities WHERE rider_id=?",riderId).toArray()[0];
   if(!phone&&!rider){
    this.sql.exec("INSERT INTO reviewed_rider_identities VALUES(?,?,'approved')",phoneKey,riderId);
    return {status:'approved'};
   }
   if(phone?.rider_id===riderId&&rider?.phone_key===phoneKey&&phone.state==='approved'&&rider.state==='approved')return {status:'approved'};
   // Never transfer an existing ID or phone association. Quarantine involved
   // mappings until separately reviewed; no automatic override or deletion.
   for(const [kind,value] of [['phone',phoneKey],['rider',riderId],...(phone?[['rider',phone.rider_id]]:[]),...(rider?[['phone',rider.phone_key]]:[])])this.sql.exec("INSERT OR IGNORE INTO reviewed_rider_conflicts(kind,value) VALUES(?,?)",kind,value);
   this.sql.exec("UPDATE reviewed_rider_identities SET state='review_required' WHERE phone_key=? OR rider_id=?",phoneKey,riderId);
   return {status:'review_required'};
  });
 }
 async resolve(phoneKey){
  if(!hash(phoneKey))return null;
  const row=this.sql.exec("SELECT rider_id,state FROM reviewed_rider_identities WHERE phone_key=?",phoneKey).toArray()[0];
  if(row?.state!=='approved'||!validRider(row.rider_id)||this.sql.exec("SELECT value FROM reviewed_rider_conflicts WHERE (kind='phone' AND value=?) OR (kind='rider' AND value=?)",phoneKey,row.rider_id).toArray().length)return null;
  return {riderId:row.rider_id};
 }
 async resolveRider(riderId){
  if(!validRider(riderId))return null;
  const row=this.sql.exec("SELECT phone_key,state FROM reviewed_rider_identities WHERE rider_id=?",riderId).toArray()[0];
  if(row?.state!=='approved'||!hash(row.phone_key)||this.sql.exec("SELECT value FROM reviewed_rider_conflicts WHERE (kind='phone' AND value=?) OR (kind='rider' AND value=?)",row.phone_key,riderId).toArray().length)return null;
  return {phoneKey:row.phone_key};
 }
}
export async function createReviewedRiderIdentityService({environment,productionReady=false,registry,loadExistingProfile,authenticateOwner,origin,phoneKeySecret}={}){
 if((environment!=='staging'&&!(environment==='production'&&productionReady===true))||!['approve','resolve','resolveRider'].every(k=>typeof registry?.[k]==='function')||typeof loadExistingProfile!=='function'||typeof authenticateOwner!=='function'||typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||!(phoneKeySecret instanceof Uint8Array)||phoneKeySecret.length!==32)throw Error('Trusted identity services required');
 const key=await crypto.subtle.importKey('raw',phoneKeySecret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 // Separate domain from the temporary verification challenges and rate limits.
 const phoneKey=async p=>hex(await crypto.subtle.sign('HMAC',key,encode('brc-reviewed-rider-identity-v1:'+p)));
 async function matches(id,phone){
  const profile=await loadExistingProfile(id);
  return profile?.riderId===id&&normalizeRiderPhone(profile.phone)===phone;
 }
 return Object.freeze({
  // The contact attestation is an explicit verified owner's decision, never
  // an assertion accepted at a rider-facing endpoint. The legacy phone index
  // alone is not sufficient, even if an SMS code was verified.
  async approveExisting(request,{riderId,verifiedContactPhone,contactVerified}={}){
   const u=new URL(request.url);
   if(request.method!=='POST'||u.origin!==origin||u.pathname!=='/secure-admin/rider-identity-review'||u.search||request.headers.get('Origin')!==origin)throw Error('Identity unavailable');
   const actor=await authenticateOwner(request);
   const phone=normalizeRiderPhone(verifiedContactPhone);
   if(actor?.role!=='owner'||typeof actor.id!=='string'||!actor.id.trim()||!validRider(riderId)||!phone||contactVerified!==true)throw Error('Identity unavailable');
   if(!await matches(riderId,phone))throw Error('Identity unavailable');
   return registry.approve(await phoneKey(phone),riderId);
  },
  // Only called after the verified-phone-login proof consumer receives exact
  // provider approval. Recheck the authoritative profile; never return profile
  // content, create a new profile, or treat a current phone as historical proof.
  async resolveExistingRider(value){
   const phone=normalizeRiderPhone(value);
   if(!phone)return null;
   const row=await registry.resolve(await phoneKey(phone));
   if(!validRider(row?.riderId)||!await matches(row.riderId,phone))return null;
   return {riderId:row.riderId,phone};
  },
  // Use on every protected session access, including the notification alias
  // endpoint. A previously issued cookie is not enough after identity drift.
  async validateRiderSession(actor){
   try{
    if(actor?.role!=='rider'||!validRider(actor.id))return null;
    const row=await registry.resolveRider(actor.id);
    if(!hash(row?.phoneKey))return null;
    const profile=await loadExistingProfile(actor.id),phone=normalizeRiderPhone(profile?.phone);
    if(profile?.riderId!==actor.id||!phone||await phoneKey(phone)!==row.phoneKey)return null;
    return {id:actor.id,role:'rider'};
   }catch{return null}
  }
 });
}

// Integration seam: mount protected routes against this guard, not the bare
// session reader. Logout remains with the existing session service.
export function createReviewedRiderSessionGuard({sessions,identities}={}){
 if(typeof sessions?.authenticate!=='function'||typeof identities?.validateRiderSession!=='function')throw Error('Trusted session services required');
 return Object.freeze({async authenticate(request){
  try{return await identities.validateRiderSession(await sessions.authenticate(request))}catch{return null}
 }});
}
