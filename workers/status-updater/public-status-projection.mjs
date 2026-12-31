// Public GET only: exact receipt match, no mutation of STATUS_STORE or booking records.
// When enabled, fail closed on unknown/mismatched/failed synchronization lookup.
export async function projectPublicStatus(current,env,{timeoutMs=1500}={}){
  if(env.BRC_SONA_PUBLIC_STATUS_ENABLED!=='true'||!current)return current;
  let timer, effective='offline', effectiveAt=null;
  try{
    const result=await Promise.race([
      env.SONA_PUBLIC_STATUS_RPC.publicStatus({status:current.status,lastUpdated:current.lastUpdated}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('availability lookup timeout')),timeoutMs)})
    ]);
    if(['online','away','offline'].includes(result?.status)&&result.status===current.status)effective=result.status;
    // A verified controller morning projection may expose Limited Availability
    // without updating or racing the last manual KV receipt. It never opens
    // Online, overrides an active ride, or accepts an unverified time.
    if(result?.status==='away'&&result.morning===true&&!current.activeRideId&&
      Number.isSafeInteger(result.effectiveAt)&&result.effectiveAt>Date.parse(current.lastUpdated)&&result.effectiveAt<=Date.now()){
      effective='away';effectiveAt=result.effectiveAt;
    }
  }catch{}finally{if(timer!==undefined)clearTimeout(timer)}
  return {...current,...(effectiveAt!==null?{lastUpdated:new Date(effectiveAt).toISOString()}:{}),status:effective,online:effective==='online',message:effective==='online'?'On the Road':effective==='away'?'Limited Availability':'Offline'};
}
// Apply to the actual deployed Worker source only after verifying exact anchors.
// Does not copy or require the legacy embedded credential in the repository.
export function patchStatusWorker(source){
  const replace=(before,after)=>{if(source.split(before).length!==2)throw Error('Status Worker anchor mismatch');source=source.replace(before,()=>after)};
  replace('      const current = safeParse(stored, buildDefaultStatus());','      const current = await projectPublicStatus(safeParse(stored, buildDefaultStatus()), env);');
  replace('      let parsed = safeParse(stored, buildDefaultStatus());','      let parsed = await projectPublicStatus(safeParse(stored, buildDefaultStatus()), env);');
  return "import {projectPublicStatus} from './public-status-projection.mjs';\n"+source;
}

