// Private, opt-in venue inquiry classification. Actual keywords and mappings are
// encrypted Worker configuration, never source, response, or public metadata.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const venueId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const eventId=v=>typeof v==='string'&&/^AC[A-Za-z0-9_-]{1,126}$/.test(v);
const normalizeKeyword=s=>typeof s==='string'?s.trim().replace(/\s+/g,' ').toUpperCase():'';
function parse(raw){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).length>5120)return null;
 try{const a=JSON.parse(raw);if(!Array.isArray(a)||!a.length||a.length>20)return null;const seen=new Set(),venues=new Set();const out=[];
  for(const v of a){if(!v||Object.keys(v).length!==3||!venueId(v.venueId)||venues.has(v.venueId)||!Array.isArray(v.requesters)||!v.requesters.length||v.requesters.length>50)return null;
   const key=normalizeKeyword(v.keyword);if(!/^[A-Z][A-Z0-9 ]{2,39}$/.test(key)||key==='RED'||/\b(?:VERIFY|VERIFICATION|CODE)\b/.test(key)||seen.has(key))return null;
   if(v.requesters.some(p=>typeof p!=='string'||normalizeRiderPhone(p)!==p)||new Set(v.requesters).size!==v.requesters.length)return null;
   seen.add(key);venues.add(v.venueId);out.push({key,venueId:v.venueId,requesters:new Set(v.requesters)});
  }
  if(out.some(x=>out.some(y=>x!==y&&(x.key.startsWith(y.key+' ')||y.key.startsWith(x.key+' ')))))return null;
  return out;
 }catch{return null}
}
// Called solely from the validated inbound webhook callback. No automatic
// confirmation, reply, reservation, payer attribution, invoice, or charge.
export function venueInquiryClassifier(env){
 const records=env?.BRC_VENUE_INTAKE_ENABLED==='true'?parse(env.BRC_VENUE_INTAKE_CONFIG):null;
 if(!records)return ()=>({kind:'ordinary'});
 return event=>{
  if(typeof event?.text!=='string')return {kind:'ordinary'};
  const text=normalizeKeyword(event.text);const v=records.find(x=>text===x.key||text.startsWith(x.key+' ')||text.startsWith(x.key+':'));
  if(!v)return {kind:'ordinary'};
  if(event.text.length>4096||!eventId(event.id)||!Number.isSafeInteger(event.eventAt)||event.eventAt<=0||!v.requesters.has(event.phone))return {kind:'blocked'};
  return {kind:'inquiry',venueId:v.venueId,providerMessageId:event.id,eventAt:event.eventAt};
 };
}
// Store only the minimum reference required for private owner review. The
// original message and requester contact remain in Quo; no raw SMS duplication.
export function createVenueInquiryReceiver({env,storage,classifyManaged}={}){
 const classify=venueInquiryClassifier(env);
 return async event=>{
  let v=classify(event);if(v.kind==='ordinary'&&env?.BRC_VENUE_INTAKE_ENABLED==='true'&&typeof classifyManaged==='function'&&!/^RED(?:$|[ :])/.test(normalizeKeyword(event?.text)))v=await classifyManaged(event);if(v.kind==='ordinary')return false;if(v.kind==='blocked')return true;
  if(!storage?.sql||typeof storage.transactionSync!=='function')throw Error('Private inquiry journal unavailable');
  storage.transactionSync(()=>{
   storage.sql.exec('CREATE TABLE IF NOT EXISTS venue_inquiry_refs (provider_message_id TEXT PRIMARY KEY, venue_id TEXT NOT NULL, event_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN (\'PENDING_REVIEW\',\'REVIEWED\')))');
   const existing=storage.sql.exec('SELECT venue_id,event_at FROM venue_inquiry_refs WHERE provider_message_id=?',v.providerMessageId).toArray()[0];
   if(existing){if(existing.venue_id!==v.venueId||existing.event_at!==v.eventAt)throw Error('Inquiry reference conflict');return;}
   storage.sql.exec("INSERT INTO venue_inquiry_refs (provider_message_id,venue_id,event_at,state) VALUES (?,?,?,'PENDING_REVIEW')",v.providerMessageId,v.venueId,v.eventAt);
  });
  return true;
 };
}
