// Unmounted server-side phone-verification composition. No provider calls without
// explicit trusted adapters. Never pass client-supplied actor/riderId or raw code to logs.
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const token=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const encode=s=>new TextEncoder().encode(s);
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',encode(s)));
const validDigest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validRef=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const validRider=x=>typeof x==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(x);
const safeClock=t=>Number.isSafeInteger(t)&&t>=0;
export function normalizeRiderPhone(value){
 if(typeof value!=='string'||value.length>32||!/^[+0-9 ().-]+$/.test(value))return null;
 const compact=value.replace(/[ ().-]/g,'');
 const national=compact.startsWith('+1')?compact.slice(2):compact.length===11&&compact.startsWith('1')?compact.slice(1):compact;
 return /^[2-9][0-9]{2}[2-9][0-9]{6}$/.test(national)?'+1'+national:null;
}
// contract: limiter reserves before any send, with private phone key and trusted
// edge client key; existing-profile resolver returns exactly one matching record
// or null; never infer proof from the legacy phone index or create a duplicate.
export async function createVerifiedPhoneLogin({provider,challenges,limiter,resolveExistingRider,phoneKeySecret,now=Date.now,ttlMs=300000}={}){
 if(typeof provider?.start!=='function'||typeof provider?.check!=='function'||!['create','claim','complete'].every(k=>typeof challenges?.[k]==='function')||typeof limiter?.reserve!=='function'||typeof resolveExistingRider!=='function'||!(phoneKeySecret instanceof Uint8Array)||phoneKeySecret.length!==32||!Number.isSafeInteger(ttlMs)||ttlMs<1000||ttlMs>600000)throw Error('Trusted identity services required');
 const key=await crypto.subtle.importKey('raw',phoneKeySecret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const phoneKey=async phone=>hex(await crypto.subtle.sign('HMAC',key,encode('brc-phone-v1:'+phone)));
 const clock=()=>{const t=now();if(!safeClock(t)||!safeClock(t+ttlMs))throw Error('Invalid clock');return t};
 return {
  async begin({phone:input}={},trustedClientKey){
   const phone=normalizeRiderPhone(input);
   if(!phone||!validDigest(trustedClientKey))throw Error('Verification unavailable');
   const hash=await phoneKey(phone);
   if(await limiter.reserve({phoneKey:hash,clientKey:trustedClientKey,nowMs:clock()})!==true)throw Error('Verification unavailable');
   // Provider owns code delivery, generation and verification. No profile lookup yet.
   let result;try{result=await provider.start({phone})}catch{throw Error('Verification unavailable')}
   if(result?.status!=='pending'||result.phone!==phone||!validRef(result.reference))throw Error('Verification unavailable');
   const challenge=token();
   await challenges.create(await digest(challenge),{phoneKey:hash,reference:result.reference,expiresAt:clock()+ttlMs});
   return {challenge};
  },
  // Plug into existing createRiderSessions.consumeVerifiedProof once mounted.
  // The internal caller passes only the bounded challenge, phone and code.
  async consumeVerifiedProof(input){
   const phone=normalizeRiderPhone(input?.phone);
   if(!phone||!validDigest(input?.challenge)||typeof input.code!=='string'||!/^\d{6}$/.test(input.code))return null;
   const id=await digest(input.challenge),claimId=token(),hash=await phoneKey(phone);
   const row=await challenges.claim(id,hash,claimId,clock());
   if(!row)return null;
   let result;try{result=await provider.check({reference:row.reference,phone,code:input.code})}
   catch{await challenges.complete(id,claimId,'closed');return null}
   const exact=result?.reference===row.reference&&result.phone===phone;
   const approved=exact&&result.status==='approved'&&clock()<row.expiresAt;
   // Clear the claim before an identity can be issued. Failed/ambiguous
   // outcomes close; only a definite pending result permits another attempt.
   const completed=await challenges.complete(id,claimId,exact&&result.status==='pending'&&clock()<row.expiresAt?'retry':'closed');
   if(!completed||!approved)return null;
   // Resolve after proof, from the authoritative mapping, never caller identity.
   // Reject missing, inconsistent or ambiguous mappings; no auto-registration.
   const profile=await resolveExistingRider(phone);
   return validRider(profile?.riderId)&&normalizeRiderPhone(profile.phone)===phone?{riderId:profile.riderId}:null;
  }
 };
}
