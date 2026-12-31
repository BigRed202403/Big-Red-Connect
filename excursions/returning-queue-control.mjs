// Only called inside the existing authenticated DispatchAutomation Workflow.
// No HTTP route, arbitrary RPC, user data, secret or storage access is exposed.
export async function runReturningQueueControl(payload,env){
 if(!['returningQueueStatus','returningQueueDrain'].includes(payload?.operation)||Object.keys(payload).length!==1||env.BRC_SONA_PREFLIGHT_ENABLED!=='true'||!env.SONA_AVAILABILITY_RPC)return {ok:false,reason:'unavailable'};
 try{
  const rpc=env.SONA_AVAILABILITY_RPC,drain=payload.operation==='returningQueueDrain';
  const result=drain?await rpc.drainReturningQueue():await rpc.returningQueueStatus();
  if(!result||result.ok===false)return {ok:false,reason:result?.reason==='armed-or-processing'?'armed-or-processing':'unavailable'};
  if(!Number.isInteger(result.pending)||result.pending<0||result.pending>64||typeof result.alarmScheduled!=='boolean'||typeof result.processing!=='boolean'||typeof result.armed!=='boolean')return {ok:false,reason:'unverified'};
  const out={ok:true,pending:result.pending,alarmScheduled:result.alarmScheduled,processing:result.processing,armed:result.armed,drained:result.pending===0&&!result.alarmScheduled&&!result.processing&&!result.armed};
  if(drain){if(!Number.isInteger(result.removed)||result.removed<0||result.removed>64||!out.drained)return {ok:false,reason:'unverified'};out.removed=result.removed}
  return out;
 }catch{return {ok:false,reason:'unavailable'}}
}
