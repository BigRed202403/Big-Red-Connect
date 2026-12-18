// Private server-side resolver. Manual tender is an authenticated operator's
// explicit confirmation of receipt, not an independent provider verification.
const valid=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const positive=x=>Number.isSafeInteger(x)&&x>0;
export async function resolveSettlementReceipt({sql,intents,bookingId,expectedRevision,action,actor}){
 if(!valid(bookingId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!valid(actor?.id)||!['driver','admin'].includes(actor.role)||actor.csrfVerified!==true)return null;
 const row=sql.exec('SELECT revision,record FROM booking_state WHERE id=?',bookingId).toArray()[0];
 if(!row||row.revision!==expectedRevision)return null;
 const b=JSON.parse(row.record);
 if(b.id!==bookingId)return null;
 const standard=b.kind==='standard',rideKind=standard?'standard':'excursion';
 const amountCents=standard?b.finalFare?.totalCents:b.finalFare?.balanceCents;
 if(!positive(amountCents)||!positive(b.finalFare?.totalCents))return null;
 if(standard?(b.status!=='completed'||b.paymentStatus!=='awaiting_payment'||b.paidCents!==0||b.fareCents!==amountCents||b.finalFare.surchargeCents!==0):(b.status!=='awaiting_balance'||!Number.isSafeInteger(b.paidCents)||b.paidCents<0||b.finalFare.totalCents-b.paidCents!==amountCents))return null;
 const balance=intents.get(bookingId,'balance'),reservation=intents.get(bookingId,'reservation');
 if(action==='verify_square'){
  if(b.paymentMethod!=='square'||balance?.state!=='verified'||!valid(balance.reference)||balance.intent?.amountCents!==amountCents||balance.intent?.bookingId!==bookingId||balance.intent?.purpose!=='balance')return null;
  if(standard&&reservation)return null;
  if(!standard&&(reservation?.state!=='verified'||reservation.reference!==b.reservationReference||reservation.intent?.amountCents!==6000))return null;
  return {verified:true,bookingId,rideKind,method:'square',amountCents,reference:balance.reference};
 }
 if(action!=='record_received'||actor.confirmedReceived!==true||balance||reservation||!(standard?['cash','cash_app','venmo']:['cash_app','venmo']).includes(b.paymentMethod))return null;
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['manual-tender',bookingId])));
 const reference='manual-'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
 return {verified:true,bookingId,rideKind,method:b.paymentMethod,amountCents,reference};
}
