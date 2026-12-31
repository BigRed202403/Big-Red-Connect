const key='brc-sms-claims-v1';
const valid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const eid=x=>typeof x==='string'&&/^AC[A-Za-z0-9_-]{1,126}$/.test(x);
const epoch=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
const TTL=86400000;
// Caller must serialize with availability changes in the existing DO.
// One atomic storage put records both keys, including failed/unknown sends.
export async function claimSms(storage,{key:digest,epoch:period,eventId},currentEpoch,now=Date.now(),scope='off-duty'){
 if(!['off-duty','on-duty'].includes(scope))return false;
 const storageKey=scope==='off-duty'?key:'brc-sms-on-duty-claims-v1';
 if(!valid(digest)||!epoch(period)||period!==currentEpoch||!eid(eventId)||!Number.isSafeInteger(now))return false;
 const old=await storage.get(storageKey);
 const other=await storage.get(scope==='off-duty'?'brc-sms-on-duty-claims-v1':key);
 if(other!==undefined&&(!other||!Array.isArray(other.events)))throw Error('Claim state unavailable');
 if(other?.events.some(e=>e.id===eventId&&Number.isSafeInteger(e.at)&&e.at>now-TTL))return false;
 if(other?.events.some(e=>e.recipient===digest&&Number.isSafeInteger(e.at)&&e.at>now-3*3600000))return false;
 if(old!==undefined&&(!old||!epoch(old.epoch)||!Array.isArray(old.recipients)||!Array.isArray(old.events)))throw Error('Claim state unavailable');
 const recipients=old?.epoch===period?old.recipients.slice():[];
 const events=(old?.events??[]).filter(e=>Number.isSafeInteger(e.at)&&e.at>now-TTL);
 if(recipients.includes(digest)||events.some(e=>e.id===eventId)||recipients.length>=1000||events.length>=2000)return false;
 recipients.push(digest);events.push({id:eventId,at:now,recipient:digest});
 await storage.put(storageKey,{epoch:period,recipients,events});
 return true;
}
export async function smsRecipientDigest(secret,phone){
 if(typeof secret!=='string'||!secret||typeof phone!=='string')throw Error('Digest unavailable');
 const enc=new TextEncoder();
 const k=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=await crypto.subtle.sign('HMAC',k,enc.encode('brc-sms-reply-v1:'+phone));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
// Epoch changes only when a continuous off-duty period begins.
export function applySmsEpoch(state,view){
 const route=view?.routing;
 if(!['on-duty','off-duty'].includes(route)||!Number.isSafeInteger(state.eventAt)||state.eventAt<=0)return null;
 if(state.smsRoute!==route||typeof state.smsEpoch!=='string'){
  state.smsRoute=route;state.smsEpoch=route==='off-duty'?crypto.randomUUID():null;
 }
 return route==='off-duty'?state.smsEpoch:null;
}
