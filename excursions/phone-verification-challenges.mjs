// Private SQLite store for provider verification challenges; no phone number,
// code, or raw opaque challenge is stored. A keyed phone digest is supplied by
// the trusted host. Closed records retain unique provider refs until expiry.
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const ref=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const whole=x=>Number.isSafeInteger(x)&&x>=0;
export class PhoneVerificationChallenges {
 constructor(ctx){
  this.storage=ctx.storage;this.sql=ctx.storage.sql;
  this.sql.exec("CREATE TABLE IF NOT EXISTS phone_verification_challenges (digest TEXT PRIMARY KEY, phone_key TEXT NOT NULL, provider_ref TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, claim_id TEXT, state TEXT NOT NULL DEFAULT 'pending')");
  this.sql.exec("CREATE INDEX IF NOT EXISTS phone_verification_expiry ON phone_verification_challenges(expires_at)");
 }
 async fetch(){return new Response('Not found',{status:404})}
 async create(id,r){
  if(!hash(id)||!hash(r?.phoneKey)||!ref(r.reference)||!whole(r.expiresAt))throw Error('Invalid challenge');
  this.sql.exec("INSERT INTO phone_verification_challenges(digest,phone_key,provider_ref,expires_at) VALUES(?,?,?,?)",id,r.phoneKey,r.reference,r.expiresAt);
 }
 async claim(id,key,claimId,now){
  if(!hash(id)||!hash(key)||!hash(claimId)||!whole(now))return null;
  return this.storage.transactionSync(()=>{
   const r=this.sql.exec("SELECT * FROM phone_verification_challenges WHERE digest=?",id).toArray()[0];
   if(!r||r.phone_key!==key||r.expires_at<=now||r.attempts>=5||r.state!=='pending'||r.claim_id!==null)return null;
   this.sql.exec("UPDATE phone_verification_challenges SET claim_id=?,attempts=attempts+1 WHERE digest=?",claimId,id);
   return {reference:r.provider_ref,expiresAt:r.expires_at};
  });
 }
 async complete(id,claimId,outcome){
  if(!hash(id)||!hash(claimId)||!['retry','closed'].includes(outcome))return false;
  return this.storage.transactionSync(()=>{
   const r=this.sql.exec("SELECT attempts,claim_id,state FROM phone_verification_challenges WHERE digest=?",id).toArray()[0];
   if(!r||r.state!=='pending'||r.claim_id!==claimId)return false;
   const state=outcome==='retry'&&r.attempts<5?'pending':'closed';
   this.sql.exec("UPDATE phone_verification_challenges SET state=?,claim_id=NULL WHERE digest=?",state,id);
   return true;
  });
 }
 async pruneExpired(now=Date.now()){
  if(!whole(now))throw Error('Invalid clock');
  this.sql.exec("DELETE FROM phone_verification_challenges WHERE digest IN (SELECT digest FROM phone_verification_challenges WHERE expires_at<=? ORDER BY expires_at LIMIT 500)",now);
 }
}
