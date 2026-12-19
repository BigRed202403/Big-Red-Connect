// Read-only Sandbox connectivity probe. Never call the production API.
// Credentials come only from the isolated Worker's server-side bindings.
const valid=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
// Static codes only: never return provider bodies, identifiers, credentials or error strings.
export const sandboxFailureCodes=Object.freeze(['DISABLED','TOKEN_MISSING','LOCATION_MISSING','VERSION_INVALID','SQUARE_AUTH','SQUARE_NOT_FOUND','SQUARE_RATE_LIMIT','SQUARE_REQUEST_REJECTED','SQUARE_UNAVAILABLE','SQUARE_RESPONSE_INVALID','LOCATION_MISMATCH','LOCATION_INACTIVE','LOCATION_CURRENCY','LOCATION_CAPABILITY','SQUARE_NETWORK','UNKNOWN']);
const fail=reason=>({ok:false,reason});
export async function diagnoseSquareSandboxLocation(env,fetcher=fetch){
 if(env?.EXCURSION_ENVIRONMENT!=='staging'||env?.EXCURSION_SQUARE_SANDBOX_CHECK!=='true')return fail('DISABLED');
 const token=env.SQUARE_SANDBOX_ACCESS_TOKEN,location=env.SQUARE_SANDBOX_LOCATION_ID,version=env.SQUARE_SANDBOX_API_VERSION;
 if(!valid(token,500))return fail('TOKEN_MISSING');
 if(!valid(location,50)||location==='main')return fail('LOCATION_MISSING');
 if(!valid(version,10)||!/^\d{4}-\d{2}-\d{2}$/.test(version))return fail('VERSION_INVALID');
 let res;
 try{
  res=await fetcher('https://connect.squareupsandbox.com/v2/locations/'+encodeURIComponent(location),{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,'Square-Version':version,Accept:'application/json'}});
 }catch{return fail('SQUARE_NETWORK')}
 if(!res.ok)return fail(res.status===401||res.status===403?'SQUARE_AUTH':res.status===404?'SQUARE_NOT_FOUND':res.status===429?'SQUARE_RATE_LIMIT':res.status>=500?'SQUARE_UNAVAILABLE':'SQUARE_REQUEST_REJECTED');
 let data;
 try{data=await res.json()}catch{return fail('SQUARE_RESPONSE_INVALID')}
 const l=data?.location;
 if(data?.errors?.length||!l)return fail('SQUARE_RESPONSE_INVALID');
 if(l.id!==location)return fail('LOCATION_MISMATCH');
 if(l.status!=='ACTIVE')return fail('LOCATION_INACTIVE');
 if(l.currency!=='USD')return fail('LOCATION_CURRENCY');
 if(!Array.isArray(l.capabilities)||!l.capabilities.includes('CREDIT_CARD_PROCESSING'))return fail('LOCATION_CAPABILITY');
 return {ok:true};
}
export async function verifySquareSandboxLocation(env,fetcher=fetch){return (await diagnoseSquareSandboxLocation(env,fetcher)).ok===true}
