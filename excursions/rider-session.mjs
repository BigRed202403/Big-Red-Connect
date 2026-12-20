// Isolated server-side session primitive. Never mount until a trusted one-time
// identity proof consumer and strongly consistent private store are supplied.
// Store contract: create(key, record) atomically rejects collisions; get(key)
// is strongly consistent; delete(key) revokes immediately. No public KV.
export const SESSION_COOKIE = '__Host-brc-rider';
const tokenPattern = /^[a-f0-9]{64}$/;
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 200 && id.trim() === id;
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
const digest = async token => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
function readToken(request) {
 const matches = (request.headers.get('Cookie') || '').split(';').map(x=>x.trim()).filter(x=>x.startsWith(SESSION_COOKIE+'='));
 if(matches.length!==1)return null;
 const token=matches[0].slice(SESSION_COOKIE.length+1);
 return tokenPattern.test(token)?token:null;
}
export function createRiderSessions({store,consumeVerifiedProof,origin,now=Date.now,ttlMs=12*60*60*1000,rolling=false}={}) {
 if(!store||!['create','get','delete'].every(k=>typeof store[k]==='function')||typeof consumeVerifiedProof!=='function')throw Error('Trusted identity and session storage required');
 const parsed=new URL(origin);
 if(parsed.protocol!=='https:'||parsed.origin!==origin||!Number.isSafeInteger(ttlMs)||ttlMs<1000||ttlMs>(rolling?30*24*60*60*1000:12*60*60*1000))throw Error('Invalid session configuration');
 if(rolling&&typeof store.renew!=='function')throw Error('Atomic renewal required');
 const sameOrigin=request=>request.headers.get('Origin')===origin;
 const cookie=(token,maxAge)=>SESSION_COOKIE+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+maxAge;
 return {
  // Proof consumer must verify possession and atomically consume a one-use
  // challenge, returning the canonical rider ID from a trusted mapping.
  async issue(proof){
   const identity=await consumeVerifiedProof(proof);
   if(!validId(identity?.riderId))throw Error('Identity not verified');
   const issuedAt=now();if(!Number.isSafeInteger(issuedAt)||!Number.isSafeInteger(issuedAt+ttlMs))throw Error('Invalid clock');
   const token=hex(crypto.getRandomValues(new Uint8Array(32)));
   await store.create(await digest(token),{riderId:identity.riderId,issuedAt,expiresAt:issuedAt+ttlMs});
   return {setCookie:cookie(token,Math.floor(ttlMs/1000))};
  },
  async authenticate(request){
   try{
    if(!['GET','HEAD'].includes(request.method)&&!sameOrigin(request))return null;
    const token=readToken(request);if(!token)return null;
    const r=await store.get(await digest(token)),t=now();
    if(!validId(r?.riderId)||!Number.isSafeInteger(t)||!Number.isSafeInteger(r.issuedAt)||!Number.isSafeInteger(r.expiresAt)||r.issuedAt>t||r.expiresAt<=t||r.expiresAt-r.issuedAt>ttlMs)return null;
    return {id:r.riderId,role:'rider'};
   }catch{return null}
  },
  async renew(request){
   if(!rolling||request.method!=='POST'||!sameOrigin(request))return null;
   const token=readToken(request);if(!token)return null;
   const key=await digest(token),t=now();
   if(!await store.renew(key,t,ttlMs))return null;
   return {setCookie:cookie(token,Math.floor(ttlMs/1000))};
  },
  async revoke(request){
   if(request.method!=='POST'||!sameOrigin(request))throw Error('Unauthorized');
   const token=readToken(request);if(token)await store.delete(await digest(token));
   return {setCookie:cookie('',0)};
  }
 };
}
