// Only the approved permanent pages may be read from the pinned release package.
const allowed=new Set(['/rider-login.html','/rider/rider.html','/rider/myride.html','/rider/profile.html','/rider/ride-request.html','/command-center.html','/admin-driver.html']);
export const RELEASE_ASSET_PREFIX='/__brc-release-pages';
const validOrigin=s=>typeof s==='string'&&s.startsWith('https://')&&new URL(s).origin===s;
export function createProductionStaticPageLoader(env,{fetcher=fetch}={}){
 return async path=>{
  if(!allowed.has(path))throw Error('Unknown release page');
  if(env.RELEASE_PAGES){
   if(typeof env.RELEASE_PAGES.fetch!=='function'||!validOrigin(env.EXCURSION_RIDER_ORIGIN))throw Error('Pinned page binding unavailable');
   // Never fall back to an older public page when a pinned asset is missing.
   return env.RELEASE_PAGES.fetch(new Request(new URL(RELEASE_ASSET_PREFIX+path,env.EXCURSION_RIDER_ORIGIN),{redirect:'error',headers:{Accept:'text/html'}}));
  }
  if(!validOrigin(env.RIDER_STATIC_ORIGIN)||env.RIDER_STATIC_ORIGIN===env.EXCURSION_RIDER_ORIGIN)throw Error('Distinct trusted static origin required');
  return fetcher(new URL(path,env.RIDER_STATIC_ORIGIN),{redirect:'error',headers:{Accept:'text/html'}});
 };
}
