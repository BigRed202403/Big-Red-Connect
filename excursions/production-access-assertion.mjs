// Verify only Cloudflare-signed application assertions, not unsigned identity headers.
const isIssuer=s=>typeof s==='string'&&/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(s);
const decode=s=>{if(!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw Error('Invalid assertion');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))};
const json=s=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(s)));
export function createAccessAssertionVerifier({fetcher=fetch,now=Date.now}={}){
 let cache={issuer:'',expires:0,keys:[]};
 return async(request,env)=>{
  try{
   const issuer=env.EXCURSION_ACCESS_ISSUER,aud=env.EXCURSION_ACCESS_AUD,owner=env.EXCURSION_OWNER_EMAIL;
   if(!isIssuer(issuer)||typeof aud!=='string'||!aud||typeof owner!=='string'||!owner||!request||new URL(request.url).origin!==env.EXCURSION_RIDER_ORIGIN)return false;
   const token=request.headers.get('Cf-Access-Jwt-Assertion');if(!token||token.length>16384)return false;
   const parts=token.split('.');if(parts.length!==3)return false;
   const [h,p,s]=parts,header=json(h),claims=json(p),t=Math.floor(now()/1000);
   if(header.alg!=='RS256'||header.typ!=='JWT'||typeof header.kid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(header.kid)||header.crit!==undefined)return false;
   if(claims.iss!==issuer||!Array.isArray(claims.aud)||!claims.aud.includes(aud)||claims.type!=='app'||typeof claims.sub!=='string'||!claims.sub||typeof claims.email!=='string'||claims.email.toLowerCase()!==owner.toLowerCase()||claims.common_name||claims.service_token_id||claims.service_token_name||claims.service_token_status===true)return false;
   if(!Number.isSafeInteger(claims.exp)||claims.exp<=t||!Number.isSafeInteger(claims.iat)||claims.iat>t+30||(claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>t)))return false;
   if(cache.issuer!==issuer||cache.expires<=now()){
    const r=await fetcher(issuer+'/cdn-cgi/access/certs',{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'}});
    if(!r.ok)return false;const data=await r.json();if(!Array.isArray(data.keys)||data.keys.length>20)return false;
    cache={issuer,expires:now()+300000,keys:data.keys};
   }
   const keys=cache.keys.filter(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
   if(keys.length!==1)return false;
   const key=await crypto.subtle.importKey('jwk',keys[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
   return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(s),new TextEncoder().encode(h+'.'+p));
  }catch{return false}
 };
}
export const verifyProductionAccessAssertion=createAccessAssertionVerifier();
