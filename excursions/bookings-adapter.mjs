// Integration seam for the existing Bookings Worker. Internal only.
// All callers must authenticate before invoking this adapter.
// Do not enable until every booking mutation is routed through one authoritative coordinator.
export const DRIVER_LOCK_KEY='BIG_RED';
export class DispatchLockError extends Error {
  constructor(message,status=503){super(message);this.status=status;}
}
export async function dispatchCommand(env,command) {
  if(!env.RESERVATION_LOCK) throw new DispatchLockError('Reservation protection unavailable');
  let response;
  try {
    const stub=env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY);
    response=await stub.fetch('https://internal.invalid/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});
  } catch {throw new DispatchLockError('Reservation protection unavailable');}
  if(response.status===409) throw new DispatchLockError('Dispatch conflict or invalid transition',409);
  if(!response.ok) throw new DispatchLockError('Reservation protection unavailable');
  let result;
  try{result=await response.json();}catch{throw new DispatchLockError('Invalid reservation protection response');}
  if(result?.ok!==true) throw new DispatchLockError('Reservation protection unavailable');
  return result;
}
export function standardRideWindow(booking,{repositionMinutes,bufferMinutes,pickupMs}){
  // Inputs must be recomputed by trusted routing logic, not accepted as rider assertions.
  const duration=booking?.metrics?.minutes;
  if(![duration,repositionMinutes,bufferMinutes,pickupMs].every(Number.isSafeInteger)||duration<=0||repositionMinutes<0||bufferMinutes<0||pickupMs<0) throw new DispatchLockError('Verified schedule required',422);
  const startMs=pickupMs-repositionMinutes*60000;
  const endMs=pickupMs+(duration+bufferMinutes)*60000;
  if(!Number.isSafeInteger(startMs)||!Number.isSafeInteger(endMs)||startMs<0||endMs<=startMs) throw new DispatchLockError('Invalid schedule',422);
  return {startMs,endMs,bufferMs:bufferMinutes*60000};
}
export function publicExcursionAvailable(){return false;}
// Do not perform lock + KV writes as if they were one transaction.
// A future coordinator must persist the authoritative booking transition and lock together,
// then project the resulting state to KV with retry/reconciliation.
