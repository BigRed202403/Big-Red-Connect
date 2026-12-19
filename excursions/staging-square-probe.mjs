// Read-only Sandbox connectivity probe. Never call the production API.
// Credentials come only from the isolated Worker's server-side bindings.
const valid=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
export async function verifySquareSandboxLocation(env,fetcher=fetch){
 if(env?.EXCURSION_ENVIRONMENT!=='staging'||env?.EXCURSION_SQUARE_SANDBOX_CHECK!=='true')return false;
 const token=env.SQUARE_SANDBOX_ACCESS_TOKEN,location=env.SQUARE_SANDBOX_LOCATION_ID,version=env.SQUARE_SANDBOX_API_VERSION;
 if(!valid(token,500)||!valid(location,50)||location==='main'||!valid(version,10)||!/^\d{4}-\d{2}-\d{2}$/.test(version))return false;
 try{
  const res=await fetcher('https://connect.squareupsandbox.com/v2/locations/'+encodeURIComponent(location),{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,'Square-Version':version,Accept:'application/json'}});
  if(!res.ok)return false;
  const data=await res.json(),l=data?.location;
  return !data?.errors?.length&&l?.id===location&&l.status==='ACTIVE'&&l.currency==='USD'&&Array.isArray(l.capabilities)&&l.capabilities.includes('CREDIT_CARD_PROCESSING');
 }catch{return false}
}
