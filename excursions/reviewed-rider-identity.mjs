// Private reviewed identity registry. Store only a keyed phone digest and
// canonical existing rider ID. Not an automatic migration of the legacy index.
// No public route or automatic reassignment. Fresh verified enrollment is
// separately gated and excluded from every fenced legacy phone and rider ID.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
import {profileSnapshotDigest} from './private-profile-migration.mjs';
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validRider=x=>typeof x==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(x);
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const encode=s=>new TextEncoder().encode(s);
export class ReviewedRiderIdentityRegistry {
 constructor(ctx){
  this.storage=ctx.storage;this.sql=ctx.storage.sql;
  this.sql.exec("CREATE TABLE IF NOT EXISTS reviewed_rider_identities (phone_key TEXT PRIMARY KEY, rider_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL)");
  this.sql.exec("CREATE TABLE IF NOT EXISTS reviewed_rider_conflicts (kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,value))");
  this.sql.exec("CREATE TABLE IF NOT EXISTS fresh_rider_claims (phone_key TEXT PRIMARY KEY, rider_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)");
  this.sql.exec("CREATE TABLE IF NOT EXISTS precutover_rider_reviews (rider_id TEXT PRIMARY KEY, phone_key TEXT NOT NULL UNIQUE, profile_digest TEXT NOT NULL)");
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

 // Reserve one canonical fresh ID before any cross-object profile seed. A
 // failed seed can be retried with the same ID, never a second profile.
 async claimFresh(phoneKey,createdAt){
  if(!hash(phoneKey)||typeof createdAt!=='string'||!Number.isFinite(Date.parse(createdAt)))throw Error('Identity unavailable');
  return this.storage.transactionSync(()=>{
   const row=this.sql.exec("SELECT * FROM reviewed_rider_identities WHERE phone_key=?",phoneKey).toArray()[0];
   const conflict=this.sql.exec("SELECT value FROM reviewed_rider_conflicts WHERE (kind='phone' AND value=?) OR (kind='rider' AND value=?)",phoneKey,row?.rider_id??'').toArray().length;
   if(conflict)return null;
   if(row){
    const claim=this.sql.exec("SELECT * FROM fresh_rider_claims WHERE phone_key=?",phoneKey).toArray()[0];
    return row.state==='pending_new'&&claim?.rider_id===row.rider_id?{riderId:claim.rider_id,createdAt:claim.created_at}:null;
   }
   const riderId='rider-new-'+crypto.randomUUID();
   this.sql.exec("INSERT INTO reviewed_rider_identities VALUES(?,?,'pending_new')",phoneKey,riderId);
   this.sql.exec("INSERT INTO fresh_rider_claims VALUES(?,?,?)",phoneKey,riderId,createdAt);
   return {riderId,createdAt};
  });
 }
 async completeFresh(phoneKey,riderId){
  if(!hash(phoneKey)||!validRider(riderId))return false;
  return this.storage.transactionSync(()=>{
   const row=this.sql.exec("SELECT * FROM reviewed_rider_identities WHERE phone_key=?",phoneKey).toArray()[0],claim=this.sql.exec("SELECT * FROM fresh_rider_claims WHERE phone_key=?",phoneKey).toArray()[0];
   if(row?.rider_id!==riderId||claim?.rider_id!==riderId||!['pending_new','approved'].includes(row.state)||this.sql.exec("SELECT value FROM reviewed_rider_conflicts WHERE (kind='phone' AND value=?) OR (kind='rider' AND value=?)",phoneKey,riderId).toArray().length)return false;
   this.sql.exec("UPDATE reviewed_rider_identities SET state='approved' WHERE phone_key=?",phoneKey);
   return true;
  });
 }
 // Pre-cutover attestations never grant sessions. Promote only after exact
 // source and destination records match the independently reviewed digest.
 async stageLegacy(riderId,phoneKey,profileDigest){
  if(!validRider(riderId)||!hash(phoneKey)||!hash(profileDigest))throw Error('Identity unavailable');
  return this.storage.transactionSync(()=>{
   const duplicate=this.sql.exec("SELECT rider_id FROM precutover_rider_reviews WHERE phone_key=?",phoneKey).toArray()[0];
   if(duplicate&&duplicate.rider_id!==riderId)return {status:'review_required'};
   this.sql.exec("INSERT INTO precutover_rider_reviews VALUES(?,?,?) ON CONFLICT(rider_id) DO UPDATE SET phone_key=excluded.phone_key,profile_digest=excluded.profile_digest",riderId,phoneKey,profileDigest);
   return {status:'staged'};
  });
 }
 async stagedLegacy(riderId,phoneKey,profileDigest){
  if(!validRider(riderId)||!hash(phoneKey)||!hash(profileDigest))return false;
  const row=this.sql.exec("SELECT phone_key,profile_digest FROM precutover_rider_reviews WHERE rider_id=?",riderId).toArray()[0];
  return row?.phone_key===phoneKey&&row.profile_digest===profileDigest;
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
// Private pre-cutover review. Caller must independently authenticate the owner;
// only masked roster data leaves this service, never notes, addresses or codes.
export async function createLegacyIdentityReview({registry,phoneKeySecret,readSnapshot,loadMigratedProfile}={}){
 if(!['stageLegacy','stagedLegacy','approve'].every(k=>typeof registry?.[k]==='function')||!(phoneKeySecret instanceof Uint8Array)||phoneKeySecret.length!==32||typeof readSnapshot!=='function'||typeof loadMigratedProfile!=='function')throw Error('Trusted review dependencies required');
 const key=await crypto.subtle.importKey('raw',phoneKeySecret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const phoneKey=async p=>hex(await crypto.subtle.sign('HMAC',key,encode('brc-reviewed-rider-identity-v1:'+p)));
 async function verifiedSnapshot(){
  const s=await readSnapshot();
  if(s?.complete!==true||!Array.isArray(s.records)||!hash(s.digest)||await profileSnapshotDigest(s.records)!==s.digest||s.records.some(p=>!validRider(p.riderId)||!normalizeRiderPhone(p.phone)))throw Error('Verified snapshot required');
  return s;
 }
 async function details(p){
  const phone=normalizeRiderPhone(p.phone),digest=await profileSnapshotDigest([p]),key=await phoneKey(phone);
  return {phone,digest,key,staged:await registry.stagedLegacy(p.riderId,key,digest)};
 }
 return Object.freeze({
  async list(){
   const s=await verifiedSnapshot(),rows=[];
   for(const p of s.records){
    const d=await details(p);
    rows.push({riderId:p.riderId,name:typeof p.name==='string'?p.name.slice(0,120):'',phoneLast4:d.phone.slice(-4),profileDigest:d.digest,staged:d.staged});
   }
   return {status:'identity_list',rows};
  },
  async stage({riderId,profileDigest,verifiedContactPhone,contactVerified}={}){
   if(!validRider(riderId)||!hash(profileDigest)||contactVerified!==true)return {status:'review_required'};
   const phone=normalizeRiderPhone(verifiedContactPhone);if(!phone)return {status:'review_required'};
   const s=await verifiedSnapshot(),p=s.records.find(x=>x.riderId===riderId);if(!p)return {status:'review_required'};
   const d=await details(p);
   if(d.digest!==profileDigest||d.phone!==phone)return {status:'review_required'};
   return registry.stageLegacy(riderId,d.key,d.digest);
  },
  async apply(expectedDigest){
   if(!hash(expectedDigest))throw Error('Verified migration required');
   const s=await verifiedSnapshot();if(s.digest!==expectedDigest)throw Error('Snapshot changed');
   let approved=0,pending=0;
   for(const p of s.records){
    const d=await details(p);
    if(!d.staged){pending++;continue}
    const migrated=await loadMigratedProfile(p.riderId);
    if(migrated?.riderId!==p.riderId||await profileSnapshotDigest([migrated])!==d.digest){pending++;continue}
    const result=await registry.approve(d.key,p.riderId);
    if(result.status==='approved')approved++;else pending++;
   }
   return {approved,pending};
  }
 });
}
export async function createReviewedRiderIdentityService({environment,productionReady=false,registry,loadExistingProfile,authenticateOwner,origin,phoneKeySecret,freshEnrollment}={}){
 if((environment!=='staging'&&!(environment==='production'&&productionReady===true))||!['approve','resolve','resolveRider'].every(k=>typeof registry?.[k]==='function')||typeof loadExistingProfile!=='function'||typeof authenticateOwner!=='function'||typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||!(phoneKeySecret instanceof Uint8Array)||phoneKeySecret.length!==32)throw Error('Trusted identity services required');
 const key=await crypto.subtle.importKey('raw',phoneKeySecret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 // Separate domain from the temporary verification challenges and rate limits.
 const phoneKey=async p=>hex(await crypto.subtle.sign('HMAC',key,encode('brc-reviewed-rider-identity-v1:'+p)));
 async function matches(id,phone){
  const profile=await loadExistingProfile(id);
  return profile?.riderId===id&&normalizeRiderPhone(profile.phone)===phone;
 }
 if(freshEnrollment!==undefined&&(!['claimFresh','completeFresh'].every(k=>typeof registry[k]==='function')||!['readLegacy','seedProfile','now'].every(k=>typeof freshEnrollment?.[k]==='function')))throw Error('Trusted enrollment services required');
 return Object.freeze({
  // Only after a provider-signed, one-time browser proof has been consumed.
  // Never called by owner phone lookup or unverified login start.
  async enrollVerifiedRider(value){
   const phone=normalizeRiderPhone(value);if(!phone||!freshEnrollment)return null;
   const key=await phoneKey(phone);
   const legacy=await freshEnrollment.readLegacy();
   if(!Array.isArray(legacy)||legacy.some(p=>!validRider(p?.riderId)||!normalizeRiderPhone(p.phone)))return null;
   if(legacy.some(p=>normalizeRiderPhone(p.phone)===phone))return null;
   const claim=await registry.claimFresh(key,new Date(freshEnrollment.now()).toISOString());
   if(!claim||legacy.some(p=>p.riderId===claim.riderId))return null;
   const profile={riderId:claim.riderId,phone,name:'',homeAddress:'',gateCode:'',notes:'',notifyPref:'both',createdAt:claim.createdAt,updatedAt:claim.createdAt};
   // The seed adapter never overwrites; exact readback is required before
   // activating the mapping. A racing identical retry may safely finish.
   if(await freshEnrollment.seedProfile(profile)!==true)return null;
   if(!await registry.completeFresh(key,claim.riderId))return null;
   return {riderId:claim.riderId,phone};
  },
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
