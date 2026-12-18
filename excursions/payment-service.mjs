// Internal sandbox orchestration. The resolver must obtain current booking,
// customer and explicit consent from trusted authoritative records.
export function createPaymentService({ledger,square,resolveIntent}){
 if(!ledger||!square||typeof resolveIntent!=='function')throw Error('Payment services required');
 async function charge({bookingId,purpose}){
  const intent=await resolveIntent({bookingId,purpose});
  if(!intent||intent.bookingId!==bookingId||intent.purpose!==purpose||intent.authorized!==true)throw Error('Payment not authorized');
  const row=ledger.prepare(intent);
  if(row.state==='verified')return row;
  if(row.state!=='prepared')throw Error('Payment outcome uncertain; reconcile first');
  const submitted=ledger.markSubmitted(bookingId,purpose);
  const payment=await square.chargeSavedCard(submitted);
  return ledger.markVerified(bookingId,purpose,payment);
 }
 async function reconcile({bookingId,purpose,paymentId}){
  const row=ledger.get(bookingId,purpose);
  if(!row||row.state!=='submitted')throw Error('No unresolved payment');
  const {customerId,amountCents,bookingReference}=row.intent;
  // Payment reference must be obtained from trusted provider reconciliation.
  const payment=await square.readPayment(paymentId,{customerId,amountCents,bookingReference});
  return ledger.markVerified(bookingId,purpose,payment);
 }
 return Object.freeze({charge,reconcile});
}
