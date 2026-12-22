// Fixed private booking-notification transport. Existing live app/key stay in
// their existing worker; the caller cannot choose a message or provider URL.
const messages={driver_request:'New ride request. Open Command Center to review.',driver_cancel:'A rider cancelled a booking. Open Command Center to review.',rider_update:'Your booking has an update. Open Rider Hub for details.',standard_accepted:'Your ride has been confirmed. Open Rider Hub for details.',standard_declined:'Your ride request could not be accommodated. Open Rider Hub for details.',standard_enroute:'Big Red is on the way. Open Rider Hub for details.',standard_arrived:'Big Red has arrived. Open Rider Hub for details.',standard_picked_up:'Your ride is in progress.',standard_completed:'Your ride is complete. Thank you for choosing Big Red Connect!',standard_cancelled:'Your ride has been cancelled. Open Rider Hub for details.'};
const riderKind=kind=>kind==='rider_update'||kind.startsWith('standard_');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(x);
const rider=x=>typeof x==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(x);
export const privateBookingPushConfigured=e=>e?.BRC_PRIVATE_BOOKING_PUSH_ENABLED==='true'&&typeof e.ONESIGNAL_API_KEY_LIVE==='string'&&!!e.ONESIGNAL_API_KEY_LIVE.trim()&&typeof e.ONESIGNAL_APP_ID_LIVE==='string'&&/^[a-f0-9-]{36}$/i.test(e.ONESIGNAL_APP_ID_LIVE);
const headers=e=>({Authorization:'Key '+e.ONESIGNAL_API_KEY_LIVE,'Content-Type':'application/json'});
export async function sendPrivateBookingPush(env,input,request=fetch){
 if(!privateBookingPushConfigured(env)||!input||Object.keys(input).length!==3||!Object.hasOwn(messages,input.kind)||!uuid(input.uuid)||!(riderKind(input.kind)?rider(input.recipient):input.recipient==='admin_driver_live'))return 'review';
 try{
  const r=await request('https://api.onesignal.com/notifications?c=push',{method:'POST',headers:headers(env),body:JSON.stringify({app_id:env.ONESIGNAL_APP_ID_LIVE,include_aliases:{external_id:[input.recipient]},target_channel:'push',idempotency_key:input.uuid,headings:{en:'Big Red Connect'},contents:{en:messages[input.kind]},ttl:600}),signal:AbortSignal.timeout(10000),redirect:'manual'});
  if(r.status===429||r.status>=500){await r.body?.cancel();return 'pending'}
  if(!r.ok){await r.body?.cancel();return 'review'}
  const b=await r.json();return typeof b?.id==='string'&&b.id.trim()?'accepted':'review';
 }catch{return 'pending'}
}
// Read-only check restricted to the fixed owner dispatch alias. Do not return
// subscriptions, tokens, tags, provider response, phone numbers, or credentials.
export async function checkPrivateBookingPush(env,request=fetch){
 if(!privateBookingPushConfigured(env))return {status:'not_configured',enabledPushSubscriptions:0};
 try{
  const r=await request('https://api.onesignal.com/apps/'+env.ONESIGNAL_APP_ID_LIVE+'/users/by/external_id/admin_driver_live',{method:'GET',headers:headers(env),signal:AbortSignal.timeout(10000),redirect:'manual'});
  if(!r.ok){await r.body?.cancel();return {status:r.status===401||r.status===403?'credential_rejected':r.status===404?'owner_alias_missing':'unavailable',enabledPushSubscriptions:0}}
  const b=await r.json();if(b?.identity?.external_id!=='admin_driver_live'||!Array.isArray(b.subscriptions))return {status:'unavailable',enabledPushSubscriptions:0};
  return {status:'verified',enabledPushSubscriptions:b.subscriptions.filter(s=>s?.enabled===true&&typeof s.type==='string'&&/push$/i.test(s.type)).length};
 }catch{return {status:'unavailable',enabledPushSubscriptions:0}}
}

// Private read-only rider subscription status. Never return provider data or tokens.
export async function checkRiderPush(env,id,request=fetch){
 if(!privateBookingPushConfigured(env)||!rider(id))return 'unknown';
 try{
  const r=await request('https://api.onesignal.com/apps/'+env.ONESIGNAL_APP_ID_LIVE+'/users/by/external_id/'+encodeURIComponent(id),{method:'GET',headers:headers(env),signal:AbortSignal.timeout(2000),redirect:'manual'});
  if(!r.ok){await r.body?.cancel();return r.status===404?'unavailable':'unknown'}
  const b=await r.json();if(b?.identity?.external_id!==id||!Array.isArray(b.subscriptions))return 'unknown';
  const push=b.subscriptions.filter(s=>typeof s?.type==='string'&&/push$/i.test(s.type));
  if(push.some(s=>s.enabled===true))return 'available';
  return push.some(s=>typeof s.enabled!=='boolean')?'unknown':'unavailable';
 }catch{return 'unknown'}
}
