// Opt-in client for authenticated rider pages. Never sends a caller-selected ID.
export function createSecureProfileClient({request=globalThis.fetch}={}){
 async function call(method,patch){
  const options={method,credentials:'same-origin',cache:'no-store',redirect:'error'};
  if(method==='PATCH'){options.headers={'Content-Type':'application/json'};options.body=JSON.stringify(patch);}
  const response=await request('/secure-rider/profile',options);
  if(!response.ok){const error=new Error('Profile unavailable');error.status=response.status;throw error;}
  return response.json();
 }
 return {
  async load(){const profile=await call('GET');if(typeof profile?.riderId!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(profile.riderId))throw Error('Invalid authenticated profile');return profile;},
  async update(patch){if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.hasOwn(patch,'riderId')||Object.hasOwn(patch,'phone'))throw Error('Invalid profile update');return call('PATCH',patch);}
 };
}
