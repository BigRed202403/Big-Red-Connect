// Private inbound-only proof. No SMS send API, raw phone, or SMS token in storage.
// Caller must mount only on a same-origin rider host; webhook is separately signed.
import { normalizeRiderPhone } from './verified-phone-login.mjs';
const encoder=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const token=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(s)));
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0;
const sms=x=>typeof x==='string'&&/^BRC VERIFY [a-f0-9]{32}$/.test(x);
const rider=x=>typeof x==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(x);
export const INBOUND_TTL_MS=300000;
export class InboundVerificationRateLimitError extends Error { constructor(){super("Verification temporarily limited");this.name="InboundVerificationRateLimitError"} }
export class InboundRiderChallenges {
 constructor(ctx){
  this.storage=ctx.storage;this.sql=ctx.storage.sql;
  this.sql.exec("CREATE TABLE IF NOT EXISTS inbound_rider_challenges (sms_key TEXT PRIMARY KEY, browser_key TEXT NOT NULL UNIQUE, phone_key TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending')");
  this.sql.exec("CREATE INDEX IF NOT EXISTS inbound_rider_expiry ON inbound_rider_challenges(expires_at)");
 }
 async create({smsKey,browserKey,phoneKey,issuedAt,expiresAt}={}){
  if(![smsKey,browserKey,phoneKey].every(hash)||!time(issuedAt)||expiresAt!==issuedAt+INBOUND_TTL_MS||!time(expiresAt))throw Error('Verification unavailable');
  this.storage.transactionSync(()=>{
   this.sql.exec("DELETE FROM inbound_rider_challenges WHERE expires_at<=?",issuedAt);
   this.sql.exec("INSERT INTO inbound_rider_challenges(sms_key,browser_key,phone_key,issued_at,expires_at) VALUES(?,?,?,?,?)",smsKey,browserKey,phoneKey,issuedAt,expiresAt);
  });
 }
 async confirm({smsKey,phoneKey,eventAt,now}={}){
  if(![smsKey,phoneKey].every(hash)||!time(eventAt)||!time(now)||eventAt>now+30000)return false;
  return this.storage.transactionSync(()=>{
   const r=this.sql.exec("SELECT * FROM inbound_rider_challenges WHERE sms_key=?",smsKey).toArray()[0];
   if(!r||r.phone_key!==phoneKey||r.state!=='pending'||now<r.issued_at||eventAt<r.issued_at||eventAt>=r.expires_at||now>=r.expires_at)return false;
   this.sql.exec("UPDATE inbound_rider_challenges SET state='verified' WHERE sms_key=?",smsKey);
   return true;
  });
 }
 async consume({browserKey,phoneKey,now}={}){
  if(![browserKey,phoneKey].every(hash)||!time(now))return false;
  return this.storage.transactionSync(()=>{
   const r=this.sql.exec("SELECT * FROM inbound_rider_challenges WHERE browser_key=?",browserKey).toArray()[0];
   if(!r||r.phone_key!==phoneKey||r.state!=='verified'||now<r.issued_at||now>=r.expires_at)return false;
   this.sql.exec("UPDATE inbound_rider_challenges SET state='consumed' WHERE browser_key=?",browserKey);
   return true;
  });
 }
}
// Verification starts reuse the existing canonical rate-limiter and phone-key domain.
// Two independent random tokens: only the SMS token is transmitted by the rider.
export async function createInboundRiderVerification({environment,productionReady=false,enabled,store,limiter,resolveExistingRider,phoneKeySecret,businessPhone,now=Date.now}={}){
 if((environment!=='staging'&&!(environment==='production'&&productionReady===true))||enabled!==true||!['create','confirm','consume'].every(k=>typeof store?.[k]==='function')||typeof limiter?.reserve!=='function'||typeof resolveExistingRider!=='function'||!(phoneKeySecret instanceof Uint8Array)||phoneKeySecret.length!==32||typeof businessPhone!=='string'||normalizeRiderPhone(businessPhone)!==businessPhone)throw Error('Verification unavailable');
 const key=await crypto.subtle.importKey('raw',phoneKeySecret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const phoneKey=async p=>hex(await crypto.subtle.sign('HMAC',key,encoder.encode('brc-phone-v1:'+p)));
 const clock=()=>{const t=now();if(!time(t)||!time(t+INBOUND_TTL_MS))throw Error('Verification unavailable');return t};
 return Object.freeze({
  async begin({phone:input}={},trustedClientKey){
   const phone=normalizeRiderPhone(input);if(!phone||phone===businessPhone||!hash(trustedClientKey))throw Error('Verification unavailable');
   const issuedAt=clock(), p=await phoneKey(phone);
   if(await limiter.reserve({phoneKey:p,clientKey:trustedClientKey,nowMs:issuedAt})!==true)throw new InboundVerificationRateLimitError();
   const message='BRC VERIFY '+token(16),browserToken=token(32);
   await store.create({smsKey:await digest(message),browserKey:await digest(browserToken),phoneKey:p,issuedAt,expiresAt:issuedAt+INBOUND_TTL_MS});
   return {browserToken,recipient:businessPhone,message,expiresAt:issuedAt+INBOUND_TTL_MS};
  },
  // Only the signature-verifying Quo ingress may call this private method.
  async acceptVerifiedMessage({phone,message,eventAt}={}){
   if(typeof phone!=='string'||normalizeRiderPhone(phone)!==phone||phone===businessPhone||!sms(message)||!time(eventAt))return false;
   return store.confirm({smsKey:await digest(message),phoneKey:await phoneKey(phone),eventAt,now:clock()});
  },
  async consumeVerifiedProof({phone:input,browserToken}={}){
   const phone=normalizeRiderPhone(input);if(!phone||!hash(browserToken))return null;
   if(!await store.consume({browserKey:await digest(browserToken),phoneKey:await phoneKey(phone),now:clock()}))return null;
   const profile=await resolveExistingRider(phone);
   return rider(profile?.riderId)&&normalizeRiderPhone(profile.phone)===phone?{riderId:profile.riderId}:null;
  }
 });
}
