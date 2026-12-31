// Pure draft planning only. No provider calls, mutations, or authorization.
// Callers must first establish owner authorization and load canonical rides
// from trusted storage. Never accept these records from a rider or webhook.
const centralDate=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
const day=86400000;
const iso=d=>new Date(d).toISOString().slice(0,10);
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
export function venueBillingWeek(timestamp){
 if(!Number.isSafeInteger(timestamp)||timestamp<=0)throw Error('Invalid completion timestamp');
 const p=Object.fromEntries(centralDate.formatToParts(timestamp).map(x=>[x.type,x.value]));
 const utc=Date.parse(p.year+'-'+p.month+'-'+p.day+'T00:00:00Z');
 const offset=(new Date(utc).getUTCDay()+6)%7;
 const monday=utc-offset*day;return {start:iso(monday),end:iso(monday+6*day)};
}
export async function planVenueInvoice({venueId,weekStart,rides}={}){
 if(!identifier(venueId)||typeof weekStart!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)||!Array.isArray(rides)||!rides.length)throw Error('Invalid invoice input');
 const start=Date.parse(weekStart+'T00:00:00Z');
 if(!Number.isFinite(start)||iso(start)!==weekStart||new Date(start).getUTCDay()!==1)throw Error('Invalid billing week');
 const seen=new Set();let totalCents=0;
 const lines=rides.map(r=>{
  if(!r||!identifier(r.id)||seen.has(r.id)||r.venueId!==venueId||r.status!=='COMPLETED'||r.ownerConfirmed!==true||r.billingPayer!=='VENUE'||r.billingState!=='UNBILLED'||!Number.isSafeInteger(r.fareCents)||r.fareCents<=0||venueBillingWeek(r.completedAt).start!==weekStart)throw Error('Ineligible or duplicate ride');
  seen.add(r.id);totalCents+=r.fareCents;if(!Number.isSafeInteger(totalCents))throw Error('Invalid aggregate amount');
  return {rideId:r.id,amountCents:r.fareCents,currency:'USD'};
 }).sort((a,b)=>a.rideId<b.rideId?-1:a.rideId>b.rideId?1:0);
 // Stable key for one weekly draft identity. Persist provider references and
 // snapshot before external writes; this alone does not provide reconciliation.
 const bytes=new TextEncoder().encode(JSON.stringify(['venue-draft-v1',venueId,weekStart]));
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 const draftKey=Array.from(digest.slice(0,20),x=>x.toString(16).padStart(2,'0')).join('');
 return {weekStart,weekEnd:iso(start+6*day),draftKey,lines,totalCents};
}
