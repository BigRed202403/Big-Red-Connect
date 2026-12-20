// Inert until explicitly mounted by the authenticated Rider Hub cutover.
// No local identity authority, background heartbeat, or automatic logout.
export function createSecureSessionGuard({request=globalThis.fetch,clock=Date.now,visible=()=>!document.hidden,intervalMs=300000}={}){
 let last=-Infinity,pending=null,stopping=false,revoked=false;
 const post=route=>request('/secure-rider/login/inbound/'+route,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:'{}'});
 async function activity(){
  if(revoked||stopping||!visible()||pending||clock()-last<intervalMs)return;
  last=clock();
  pending=Promise.resolve().then(()=>post('renew')).then(r=>r.ok).catch(()=>false);
  try{return await pending}finally{pending=null}
 }
 async function logout(){
  if(stopping||revoked)return revoked;
  stopping=true;
  try{
   if(pending)await pending;
   const r=await post('logout');
   if(r.ok)revoked=true;
   return revoked;
  }catch{return false}finally{stopping=false}
 }
 return Object.freeze({activity,logout});
}

// Mount only after the caller has verified the canonical server identity.
// The caller owns UI transitions and legacy guard exclusion.
export function mountSecureSessionGuard({guard=createSecureSessionGuard(),target=window}={}){
 const activity=event=>{if(event.isTrusted)void guard.activity()};
 const events=['pointerdown','keydown','touchstart','scroll'];
 for(const event of events)target.addEventListener(event,activity,{passive:true});
 return Object.freeze({logout:()=>guard.logout(),dispose:()=>{for(const event of events)target.removeEventListener(event,activity)}});
}

// Fail closed: a local profile never authorizes mounting this controller.
export async function connectAuthenticatedRiderGuard({request=globalThis.fetch,target=window,expectedRiderId}={}){
 if(typeof expectedRiderId!=='string'||!expectedRiderId)return null;
 try{
  const response=await request('/secure-rider/identity',{credentials:'same-origin',cache:'no-store'});
  if(!response.ok)return null;
  const identity=await response.json();
  if(identity.riderId!==expectedRiderId)return null;
  return mountSecureSessionGuard({target,guard:createSecureSessionGuard({request})});
 }catch{return null}
}
