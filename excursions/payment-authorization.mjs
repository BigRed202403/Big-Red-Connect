// Trusted server-only authorization resolver. No browser-supplied amounts or IDs.
// loadContext must read authoritative booking and rider-to-Square mappings.
export function createIntentResolver({loadContext,consent,now=Date.now,digest=crypto.subtle}={}){
 if(typeof loadContext!=='function'||typeof consent?.permits!=='function')throw Error('Trusted booking services required');
 return async ({bookingId,purpose})=>{
  if(typeof bookingId!=='string'||!bookingId||!['reservation','balance'].includes(purpose))return null;
  const c=await loadContext(bookingId);
  const b=c?.booking,t=now();
  if(!b||b.id!==bookingId||!Number.isSafeInteger(t))return null;
  let amountCents;
  const rideKind=b.kind==='standard'?'standard':'excursion';
  if(rideKind==='standard'){
   if(purpose!=='balance'||b.status!=='completed'||b.paymentStatus!=='awaiting_payment'||b.paymentMethod!=='square'||b.paidCents!==0||!Number.isSafeInteger(b.finalFare?.totalCents)||b.finalFare.totalCents<=0||b.finalFare.totalCents!==b.fareCents||b.finalFare.surchargeCents!==0)return null;
   amountCents=b.finalFare.totalCents;
  }else if(purpose==='reservation'){
   if(b.status!=='awaiting_payment'||b.driverApproved!==true||!Number.isSafeInteger(b.holdExpiresMs)||t>=b.holdExpiresMs||b.paidCents!==0)return null;
   amountCents=6000;
  }else{
   if(b.status!=='awaiting_balance'||b.paymentMethod!=='square'||!Number.isSafeInteger(b.finalFare?.balanceCents)||b.finalFare.balanceCents<=0)return null;
   amountCents=b.finalFare.balanceCents;
  }
  const {riderId,customerId,cardId,consentId,bookingReference}=c;
  if(![riderId,customerId,cardId,consentId,bookingReference].every(x=>typeof x==='string'&&x.trim())||bookingReference.length>40)return null;
  if(!consent.permits({id:consentId,bookingId,riderId,customerId,cardId,purpose,nowMs:t,rideKind,amountCents}))return null;
  const bytes=await digest.digest('SHA-256',new TextEncoder().encode(JSON.stringify([rideKind==='standard'?'brc-standard-v1':'brc-excursion-v1',bookingId,purpose])));
  const hex=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  return {bookingId,purpose,cardId,customerId,amountCents,bookingReference,consentId,authorized:true,idempotencyKey:'brc-'+hex.slice(0,40)};
 };
}
