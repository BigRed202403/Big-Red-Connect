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
