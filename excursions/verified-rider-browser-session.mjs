// Development-only browser adapter. No legacy profile is proof of identity.
// Mount callers on the same origin as the production authentication Worker.
export function createVerifiedRiderSession({request=globalThis.fetch,origin=globalThis.location?.origin}={}){
 if(typeof request!=='function'||typeof origin!=='string'||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw new Error('Secure rider origin required');
 const login='/secure-rider/login';
 async function send(path,options={}){
  const response=await request(new URL(path,origin).href,{...options,credentials:'same-origin',cache:'no-store',redirect:'error'});
  return response;
 }
 return Object.freeze({
  loginPath:login,
  async identity(){
   const response=await send('/secure-rider/identity');
   if(response.status===401)return null;
   if(!response.ok)throw new Error('Verified identity unavailable');
   const data=await response.json();
   if(typeof data?.riderId!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(data.riderId))throw new Error('Invalid verified identity');
   return Object.freeze({riderId:data.riderId});
  },
  async logout(){
   const response=await send(login+'/inbound/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   if(!response.ok)throw new Error('Server logout unsuccessful');
  }
 });
}
