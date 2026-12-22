// Private, transactionally persisted outbox; no personal or itinerary fields are sent.
const rider=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const messages={driver_request:'New ride request. Open Command Center to review.',driver_cancel:'A rider cancelled a booking. Open Command Center to review.',rider_update:'Your booking has an update. Open Rider Hub for details.',standard_accepted:'Your ride has been confirmed. Open Rider Hub for details.',standard_declined:'Your ride request could not be accommodated. Open Rider Hub for details.',standard_enroute:'Big Red is on the way. Open Rider Hub for details.',standard_arrived:'Big Red has arrived. Open Rider Hub for details.',standard_picked_up:'Your ride is in progress.',standard_completed:'Your ride is complete. Thank you for choosing Big Red Connect!',standard_cancelled:'Your ride has been cancelled. Open Rider Hub for details.'};
const riderKind=kind=>kind==='rider_update'||kind.startsWith('standard_');
export const notificationsEnabled=e=>e.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_NOTIFICATIONS_ENABLED==='true'&&e.EXCURSION_NOTIFICATIONS_READY==='true';
export class BookingNotifications{
 constructor(storage){
  this.sql=storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS booking_notifications (event_key TEXT PRIMARY KEY, uuid TEXT NOT NULL UNIQUE, recipient TEXT NOT NULL, kind TEXT NOT NULL, created_ms INTEGER NOT NULL, next_ms INTEGER NOT NULL, attempts INTEGER NOT NULL, state TEXT NOT NULL)');
 }
 enqueue(key,recipient,kind,now=Date.now()){
  if(!Object.hasOwn(messages,kind)||!Number.isSafeInteger(now)||now<0||!(riderKind(kind)?rider(recipient):recipient==='admin_driver_live'))return;
  this.sql.exec('INSERT OR IGNORE INTO booking_notifications VALUES (?,?,?,?,?,?,0,?)',key,crypto.randomUUID(),recipient,kind,now,now,'pending');
 }
 summary(now=Date.now()){
  const result={pending:0,accepted:0,review:0,expired:0,suppressed:0};
  for(const row of this.sql.exec("SELECT state,COUNT(*) AS count FROM booking_notifications WHERE created_ms>=? OR state='pending' GROUP BY state",now-86400000).toArray())if(Object.hasOwn(result,row.state))result[row.state]=row.count;
  return result;
 }
 recentCancellations(now=Date.now()){
  return this.sql.exec("SELECT event_key,state,created_ms FROM booking_notifications WHERE (event_key LIKE 'excursion:%:cancel' OR event_key LIKE 'excursion:%:rider-cancel') AND created_ms>=? ORDER BY created_ms DESC,event_key LIMIT 10",now-86400000).toArray().map(r=>({bookingId:r.event_key.split(':')[1],recipient:r.event_key.endsWith(':rider-cancel')?'driver':'rider',state:r.state,createdMs:r.created_ms}));
 }
 recentStandardUpdates(now=Date.now()){
  return this.sql.exec("SELECT event_key,kind,state,created_ms FROM booking_notifications WHERE event_key LIKE 'standard:%' AND (kind LIKE 'standard_%' OR kind IN ('rider_update','driver_cancel')) AND created_ms>=? ORDER BY created_ms DESC,event_key LIMIT 20",now-86400000).toArray().map(r=>({bookingId:r.event_key.split(':')[1],kind:r.kind==='rider_update'?'standard_update':r.kind==='driver_cancel'?'standard_cancelled':r.kind,state:r.state,recipient:r.kind==='driver_cancel'?'driver':'rider',createdMs:r.created_ms}));
 }
 async drain({send,canPush,clock=Date.now}){
  const now=clock();
  // Expire obsolete alerts rather than unexpectedly delivering yesterday's request.
  this.sql.exec("UPDATE booking_notifications SET state='expired' WHERE state='pending' AND created_ms<=?",now-15*60000);
  const items=this.sql.exec("SELECT * FROM booking_notifications WHERE state='pending' AND next_ms<=? ORDER BY created_ms,event_key LIMIT 10",now).toArray();
  for(const row of items){
   const attempts=row.attempts+1;
   // Persist a retry lease BEFORE network I/O. Same UUID on every attempt.
   this.sql.exec('UPDATE booking_notifications SET attempts=?,next_ms=? WHERE event_key=?',attempts,now+120000,row.event_key);
   let state='pending';
   try{
    if(riderKind(row.kind)&&!await canPush(row.recipient))state='suppressed';
    else state=await send(row,messages[row.kind]);
   }catch{}
   if(!['accepted','suppressed','review','pending'].includes(state))state='review';
   if(state==='pending'&&attempts>=5)state='review';
   this.sql.exec('UPDATE booking_notifications SET state=? WHERE event_key=?',state,row.event_key);
  }
  // Keep recent event keys for diagnostics/replay; contain storage growth.
  this.sql.exec("DELETE FROM booking_notifications WHERE state<>'pending' AND created_ms<?",now-30*86400000);
 }
}
export function oneSignalSender(env,fetcher=fetch){
 return async(row,message)=>{
  if(!notificationsEnabled(env))return 'review';
  if(typeof env.PRIVATE_BOOKING_PUSH?.send==='function'){
   try{const result=await env.PRIVATE_BOOKING_PUSH.send({kind:row.kind,recipient:row.recipient,uuid:row.uuid});return ['accepted','pending','review'].includes(result)?result:'review'}catch{return 'pending'}
  }
  if(!env.EXCURSION_ONESIGNAL_APP_ID||!env.EXCURSION_ONESIGNAL_API_KEY)return 'review';
  const response=await fetcher('https://api.onesignal.com/notifications?c=push',{
   method:'POST',headers:{Authorization:'Key '+env.EXCURSION_ONESIGNAL_API_KEY,'Content-Type':'application/json'},
   body:JSON.stringify({app_id:env.EXCURSION_ONESIGNAL_APP_ID,include_aliases:{external_id:[row.recipient]},target_channel:'push',idempotency_key:row.uuid,headings:{en:'Big Red Connect'},contents:{en:message},ttl:600}),
   signal:AbortSignal.timeout(10000),redirect:'error'
  });
  if(response.status===429||response.status>=500)return 'pending';
  if(!response.ok)return 'review';
  const body=await response.json();
  return typeof body?.id==='string'&&body.id.trim()?'accepted':'review';
 };
}

// Owner-only projections share a bounded, short-lived cache inside the canonical DO.
// A failed lookup never changes a booking or blocks the normal dispatch workflow.
export function createRiderPushStatus({loadProfile,lookup,clock=Date.now}){
 const cache=new Map(),inflight=new Map();let recent=[];
 return async ids=>{
  const now=clock();recent=recent.filter(t=>now-t<60000);
  const unique=[...new Set(ids)],results=new Map();
  await Promise.all(unique.map(async id=>{
   if(!rider(id)){results.set(id,id==null?'unavailable':'unknown');return}
   const cached=cache.get(id);if(cached&&cached.until>now){results.set(id,cached.status);return}
   if(inflight.has(id)){results.set(id,await inflight.get(id));return}
   if(recent.length>=8||inflight.size>=4){results.set(id,'unknown');return}
   recent.push(now);
   const task=(async()=>{
    try{
     const p=await loadProfile(id);if(p?.riderId!==id)return 'unknown';
     if(!['push','both'].includes(p.notifyPref))return typeof p.notifyPref==='string'?'unavailable':'unknown';
     const status=await lookup(id);return ['available','unavailable'].includes(status)?status:'unknown';
    }catch{return 'unknown'}
   })();
   inflight.set(id,task);const status=await task;inflight.delete(id);
   cache.delete(id);cache.set(id,{status,until:clock()+(status==='unknown'?60000:300000)});
   while(cache.size>256)cache.delete(cache.keys().next().value);
   results.set(id,status);
  }));return results;
 };
}
