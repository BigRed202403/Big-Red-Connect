// Call only after the existing Cloudflare Access owner check and a successful status PUT.
export async function attachSonaStatusReceipt({request,upstream,responseHeaders,identity,env}){
  if(env.BRC_SONA_SYNC_ENABLED!=='true'||request.method!=='PUT'||new URL(request.url).pathname!=='/secure-admin/status/status'||!upstream.ok||!identity?.email||identity?.service_token_id||identity?.service_token_name||identity?.service_token_status===true)return null;
  let receipt;
  try{receipt=await upstream.clone().json()}catch{return null}
  const status=receipt?.status?.status,eventAt=Date.parse(receipt?.status?.lastUpdated);
  if(receipt?.ok!==true||!['online','away','offline'].includes(status)||!Number.isFinite(eventAt))return null;
  // Optional explicit shift-mode selector from the owner-only Command Center.
  // Ordinary status saves omit the header and preserve the active shift.
  const mode=request.headers.get('X-BRC-Sona-Operating-Mode');
  let result;
  try{result=await env.SONA_AVAILABILITY_RPC.recordStatus({status,...(mode!==null?{mode}:{}),eventAt})}catch{result={status:'unavailable'}}
  const sync=['updated','unchanged','dry-run','retry-pending','stale','unavailable'].includes(result?.status)?result.status:'unavailable';
  responseHeaders.set('X-BRC-Sona-Sync',sync);
  const intake=['on-duty','off-duty'].includes(result?.routing)&&['online','away','offline'].includes(result?.effectiveStatus)?{routing:result.routing,effectiveStatus:result.effectiveStatus,expiresAt:Number.isFinite(result.expiresAt)?result.expiresAt:null,shiftExpiresAt:Number.isFinite(result.shiftExpiresAt)?result.shiftExpiresAt:null}:null;
  // Return legacy status receipt fields unchanged; clients can display the independent synchronization result.
  return new Response(JSON.stringify({...receipt,sonaSync:sync,...(intake?{sonaIntake:intake}:{})}),{status:upstream.status,headers:responseHeaders});
}
