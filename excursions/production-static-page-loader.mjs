// Serve only the exact pinned HTML package, without an assets router or network fallback.
import {releasePages} from './production-static-page-content.mjs';
const allowed=new Set(['/rider-login.html','/rider/rider.html','/rider/myride.html','/rider/profile.html','/rider/ride-request.html','/command-center.html','/admin-driver.html']);
export function createProductionStaticPageLoader(env,{pages=releasePages}={}){
 return async path=>{
  if(!allowed.has(path))throw Error('Unknown release page');
  const html=pages[path];
  if(typeof html!=='string'||!html)return new Response('Release page unavailable',{status:404,headers:{'Cache-Control':'no-store, private'}});
  return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 };
}
