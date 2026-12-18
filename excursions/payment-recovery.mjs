// A trusted provider lookup supplies candidates. No charge calls are made.
// Ambiguous or missing matches remain unresolved; never guess a payment ID.
export async function recoverSubmittedPayment({ledger,payments,findCandidates,bookingId,purpose}){
 const row=ledger.get(bookingId,purpose);
 if(row?.state!=='submitted')return {status:'not_pending'};
 const candidates=await findCandidates({intent:row.intent});
 if(!Array.isArray(candidates)||candidates.length!==1||typeof candidates[0]!=='string'||!candidates[0].trim())return {status:'review_required'};
 const result=await payments.reconcile({bookingId,purpose,paymentId:candidates[0]});
 if(result?.state!=='verified'||result.reference!==candidates[0])throw Error('Recovery not verified');
 return {status:'verified'};
}
// Recover verified standard/excursion balance using the coordinator's own ledger.
// Reservation recovery needs its separate durable attempt workflow.
export function applyRecoveredBalance(coordinator,bookingId,now=Date.now()){
 const row=coordinator.paymentIntents.get(bookingId,'balance');
 if(row?.state!=='verified')return {status:'review_required'};
 const b=coordinator.sql.exec('SELECT revision,record FROM booking_state WHERE id=?',bookingId).toArray()[0];
 if(!b)return {status:'review_required'};
 const record=JSON.parse(b.record);
 if(record.finalPaymentReference===row.reference&&record.status==='completed')return {status:'already_applied'};
 if(record.paymentMethod!=='square')return {status:'review_required'};
 const result=record.kind==='standard'?coordinator.finalizeStandardSquare({bookingId,paymentReference:row.reference,expectedRevision:b.revision},now):coordinator.settleExcursionBalance({bookingId,reference:row.reference,method:'square',amountCents:row.intent.amountCents,expectedRevision:b.revision},now);
 return {status:result.ok?'applied':'review_required'};
}
