import {eligibleRideText} from './sms-fallback.mjs';

// Only established, owner-engaged threads qualify. Do not infer Sona failure
// from silence, a saved contact, or a timeout on a new conversation.
export const RETURNING_TEXT = "Thanks for contacting Big Red Connect! Please reply with any missing ride details:\nPickup location:\nDestination:\nPassenger count:\nPickup date/time:\nDan will review your request when safely available. Your ride is not confirmed until Dan confirms it. This is an automated reply.";
// Recognition only: never send the previous wording or count it as human engagement.
export const LEGACY_RETURNING_TEXT = "Thanks for contacting Big Red Connect! For a ride request, please include your pickup location, destination, passenger count and requested pickup time if you haven't already. Red will personally review your request when safely available. Your ride is not confirmed until Red confirms it. This is an automated reply.";
const phone=p=>typeof p==='string'&&/^\+1[2-9]\d{9}$/.test(p);
const id=v=>typeof v==='string'&&/^AC[A-Za-z0-9_-]{1,126}$/.test(v);
const epoch=v=>typeof v==='string'&&/^on-\d{1,16}$/.test(v);
const online=d=>d?.routing==='on-duty'&&d.effectiveStatus==='online'&&d.verified===true&&epoch(d.onDutyEpoch);
// A deliberately unique, short-lived owner acceptance message can be enabled
// without enabling ordinary returning-customer replies. Only its digest is
// configured, never the owner's phone or the challenge in source or logs.
export function isReturningAcceptanceText(text){
 return typeof text==='string'&&/\bBRC TEST\b/i.test(text);
}
export async function matchesReturningAcceptance(event,config,now=Date.now){
 try{
  const t=now();
  if(!phone(event?.phone)||!/^I need a ride tonight BRC TEST [a-f0-9]{32}$/.test(event.text??'')||!Number.isSafeInteger(t)||!Number.isSafeInteger(event.eventAt))return false;
  const c=JSON.parse(config??'null');
  if(!c||!Number.isSafeInteger(c.startsAt)||!Number.isSafeInteger(c.expiresAt)||c.expiresAt<=c.startsAt||c.expiresAt-c.startsAt>900000||t<c.startsAt||t>=c.expiresAt||event.eventAt<c.startsAt||event.eventAt>=c.expiresAt||! /^[a-f0-9]{64}$/.test(c.digest??''))return false;
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(event.phone+'\n'+event.text));
  const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  return digest===c.digest;
 }catch{return false}
}
export function explicitReturningRide(text){
 if(!eligibleRideText(text))return false;
 // Keep the existing RED workflow, personal conversations, and ambiguous
 // follow-ups outside this extension. Never interpret a venue-prefixed request.
 return /^(?:(?:hi|hello|hey)[!, ]+)?(?:i|we)\s+(?:need|want|would like|am looking for|are looking for)\s+(?:a|an|to book a|to schedule a)\s+(?:ride|pickup|excursion|transportation)\b/i.test(text.trim())||
 /^(?:(?:hi|hello|hey)[!, ]+)?(?:can|could|may)\s+(?:i|we)\s+(?:get|book|schedule|request)\s+(?:a|an)\s+(?:ride|pickup|excursion)\b/i.test(text.trim())||
 /^(?:ride|pickup)\s+(?:asap|now|today|tonight|tomorrow)\b/i.test(text.trim());
}
export async function handleReturningSms({event,enabled,now=Date.now,getDuty,hasProtectedReservation,returningThreadEvidence,getRecentOutbound,claimOnce,recipientKey,send}={}){
 if(enabled!==true)return 'disabled';
 const t=now();
 if(!id(event?.id)||!phone(event?.phone)||!Number.isSafeInteger(event?.eventAt)||!Number.isSafeInteger(t)||event.eventAt>t+30000||event.eventAt<t-300000||!explicitReturningRide(event.text))return 'excluded';
 if(![getDuty,hasProtectedReservation,returningThreadEvidence,getRecentOutbound,claimOnce,recipientKey,send].every(f=>typeof f==='function'))return 'unavailable';
 try{
  const duty=await getDuty();
  if(!online(duty))return 'not-on-duty';
  if(await hasProtectedReservation(event.phone)!==false)return 'protected';
  if(await returningThreadEvidence(event)!==true)return 'unverified-thread';
  const key=await recipientKey(event.phone);
  if(typeof key!=='string'||! /^[a-f0-9]{64}$/.test(key))return 'unavailable';
  const current=await getDuty();
  if(!online(current)||current.onDutyEpoch!==duty.onDutyEpoch)return 'duty-changed';
  if(await claimOnce({key,epoch:current.onDutyEpoch,eventId:event.id})!==true)return 'duplicate';
  const last=await getDuty();
  if(!online(last)||last.onDutyEpoch!==current.onDutyEpoch)return 'duty-changed';
  if(await hasProtectedReservation(event.phone)!==false)return 'protected';
  // No retries of unknown sends, and no message if either human or Sona has
  // replied. Provider does not offer an atomic conditional send.
  if(await getRecentOutbound(event.phone,event.eventAt)!==false)return 'recent-or-unknown';
  await send({to:event.phone,text:RETURNING_TEXT});
  return 'sent';
 }catch{return 'unavailable'}
}

// Allowlisted operational telemetry only; no event, recipient, provider ID or error.
const returningStages=new Set(['gate','deadline','adapter','inbound-read','inbound-time','recipient-proof','content-proof','challenge-gate','decision','duty','reservation','claim','recipient-key','outbound-read','outbound-recent','outbound-unknown','thread','send-challenge','provider-send','queue-rpc']);
const returningOutcomes=new Set(['disabled','excluded','unavailable','unverified-thread','not-on-duty','protected','duty-changed','duplicate','recent-or-unknown','sent']);
export function returningDiagnostic(stage,outcome){
 return [returningStages.has(stage)?stage:'unknown',returningOutcomes.has(outcome)?outcome:'unknown'];
}
