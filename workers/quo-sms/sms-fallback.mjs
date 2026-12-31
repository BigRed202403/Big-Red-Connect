// Pure policy for the signed Quo ingress. No network calls at module load.
// The integration must supply trusted availability, reservation and atomic claim adapters.
export const FALLBACK_TEXT = "Thank you for contacting Big Red Connect! We're currently unavailable for immediate pickups. To request a future ride, please visit BigRedConnectOKC.com. You may also leave us a message, and we'll respond when we're available. This is an automated reply.";
const phone = p => typeof p === 'string' && /^\+1[2-9]\d{9}$/.test(p);
const id = v => typeof v === 'string' && /^AC[A-Za-z0-9_-]{1,126}$/.test(v);
const period = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
export function eligibleRideText(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 1600) return false;
  const t = input.trim();
  // Never answer verification/codes, opt-outs or likely service/dispatch follow-ups.
  if (/\b(?:verify|verification|code|stop|unsubscribe|cancel|end|quit|help|start|unstop)\b/i.test(t) ||
      /\b(?:reservation|confirmed|booked|already|existing|receipt|refund|payment|paid|here|arrived|outside|where are you|on my way|en route)\b/i.test(t)) return false;
  return /^red[.!]?$/i.test(t) ||
    /\b(?:need|want|request|schedule|book|get|looking for|can i get|do you have)\b.{0,80}\b(?:ride|pickup|transportation|excursion)\b/i.test(t) ||
    /\b(?:ride|pickup|transportation)\s+(?:asap|now|today|tonight|tomorrow)\b/i.test(t);
}
export async function handleOffDutySms({event,enabled,soleResponderVerified,now=Date.now,
  getDuty,hasProtectedReservation,claimOnce,send,recipientKey,getRecentOutbound}={}) {
  if(enabled!==true||soleResponderVerified!==true)return 'disabled';
  const time=now();
  if(!id(event?.id)||!phone(event?.phone)||!Number.isSafeInteger(event?.eventAt)||
    !Number.isSafeInteger(time)||event.eventAt>time+30000||event.eventAt<time-300000||
    !eligibleRideText(event.text))return 'excluded';
  if(![getDuty,hasProtectedReservation,claimOnce,send,recipientKey,getRecentOutbound].every(f=>typeof f==='function'))return 'unavailable';
  try{
    const duty=await getDuty();
    const off=d=>d?.routing==='off-duty'&&['away','offline'].includes(d.effectiveStatus)&&period(d.offDutyEpoch);
    if(!off(duty))return 'not-off-duty';
    // Fail closed on uncertain data. A confirmed (including future) or active ride
    // blocks the reply. Recent outbound/manual engagement also blocks it.
    if(await hasProtectedReservation(event.phone)!==false)return 'protected';
    if(await getRecentOutbound(event.phone,event.eventAt)!==false)return 'recent-or-unknown';
    const key=await recipientKey(event.phone);
    if(typeof key!=='string'||! /^[a-f0-9]{64}$/.test(key))return 'unavailable';
    const current=await getDuty();
    if(!off(current)||current.offDutyEpoch!==duty.offDutyEpoch)return 'duty-changed';
    // Atomic claim in existing durable storage. Keep claim even on uncertain send
    // outcome: never retry a possibly delivered automated response.
    if(await claimOnce({key,epoch:current.offDutyEpoch,eventId:event.id})!==true)return 'duplicate';
    const last=await getDuty();
    if(!off(last)||last.offDutyEpoch!==current.offDutyEpoch)return 'duty-changed';
    if(await hasProtectedReservation(event.phone)!==false)return 'protected';
    if(await getRecentOutbound(event.phone,event.eventAt)!==false)return 'recent-or-unknown';
    await send({to:event.phone,text:FALLBACK_TEXT});
    return 'sent';
  }catch{return 'unavailable'}
}
