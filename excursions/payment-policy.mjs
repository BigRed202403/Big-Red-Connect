// Approved universal payment policy: no customer processing surcharge.
// The previous configurable surcharge implementation is retained in Git history.
export const DEFAULT_PAYMENT_POLICY=Object.freeze({standardSurchargeEnabled:false,standardRateBps:0});
export function paymentQuote({rideKind,fareCents}={}){
 if(!['standard','excursion'].includes(rideKind)||!Number.isSafeInteger(fareCents)||fareCents<0)throw Error('Invalid authoritative fare');
 return {fareCents,surchargeCents:0,totalCents:fareCents};
}
