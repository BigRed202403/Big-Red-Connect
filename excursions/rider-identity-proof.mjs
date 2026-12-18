// Private one-use identity proof exchange. A trusted delivery/verification
// adapter must first establish possession of an enrolled identity. This module
// does not treat a phone number or legacy profile ID as evidence of possession.
const valid=x=>typeof x==='string'&&x.length>0&&x.length<=200&&x.trim()===x;
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const hash=async s=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
export function createIdentityProofs({store,resolveVerifiedIdentity,now=Date.now,ttlMs=120000}={}){
 if(!store||typeof store.create!=='function'||typeof store.consume!=='function'||typeof resolveVerifiedIdentity!=='function'||!Number.isSafeInteger(ttlMs)||ttlMs<1000||ttlMs>300000)throw Error('Trusted proof services required');
 return {
  // Only callable by a private, authenticated verification adapter. Resolver
  // must validate actual provider evidence and atomically reject its replay.
  async issue(evidence){
   const identity=await resolveVerifiedIdentity(evidence);
   if(!valid(identity?.riderId))throw Error('Identity not verified');
   const t=now();if(!Number.isSafeInteger(t)||!Number.isSafeInteger(t+ttlMs))throw Error('Invalid clock');
   const token=hex(crypto.getRandomValues(new Uint8Array(32)));
   await store.create(await hash(token),{riderId:identity.riderId,expiresAt:t+ttlMs});
   return token;
  },
  async consume(token){
   if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;
   const t=now();if(!Number.isSafeInteger(t))return null;
   const row=await store.consume(await hash(token),t);
   return valid(row?.riderId)&&Number.isSafeInteger(row.expiresAt)&&row.expiresAt>t?{riderId:row.riderId}:null;
  }
 };
}
