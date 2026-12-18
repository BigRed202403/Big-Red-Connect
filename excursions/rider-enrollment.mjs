// Operator-assisted enrollment for isolated staging. The operator must verify
// the rider through an independently established contact channel before issuing.
// No public issuance route or automatic trust of legacy phone/profile fields.
const valid=x=>typeof x==='string'&&x.length>0&&x.length<=200&&x.trim()===x;
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const digest=async s=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
export function createRiderEnrollment({store,authenticateOwner,origin,now=Date.now,ttlMs=300000}={}){
 if(!store||typeof store.create!=='function'||typeof store.consume!=='function'||typeof authenticateOwner!=='function'||new URL(origin).origin!==origin||!origin.startsWith('https://')||!Number.isSafeInteger(ttlMs)||ttlMs<1000||ttlMs>600000)throw Error('Trusted enrollment services required');
 return {
  async issue(request,{riderId,contactVerified}={}){
   if(request.method!=='POST'||new URL(request.url).origin!==origin||request.headers.get('Origin')!==origin)throw Error('Unauthorized enrollment');
   const actor=await authenticateOwner(request);
   if(actor?.role!=='owner'||!valid(actor.id)||!valid(riderId)||contactVerified!==true)throw Error('Verified owner and contact required');
   const t=now();if(!Number.isSafeInteger(t)||!Number.isSafeInteger(t+ttlMs))throw Error('Invalid clock');
   const token=hex(crypto.getRandomValues(new Uint8Array(32)));
   await store.create(await digest(token),{riderId,expiresAt:t+ttlMs});
   return token;
  },
  async resolveVerifiedIdentity(token){
   if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;
   const t=now();if(!Number.isSafeInteger(t))return null;
   const row=await store.consume(await digest(token),t);
   return valid(row?.riderId)&&Number.isSafeInteger(row.expiresAt)&&row.expiresAt>t?{riderId:row.riderId}:null;
  }
 };
}
