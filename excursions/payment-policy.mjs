// Isolated quote logic only; no live surcharge capability.
// Inputs must originate from trusted fare, provider and admin policy records.
export const DEFAULT_PAYMENT_POLICY=Object.freeze({standardSurchargeEnabled:false,standardRateBps:200});
export function paymentQuote({rideKind,fareCents,method,fundingType,policy=DEFAULT_PAYMENT_POLICY,eligibility}={}){
 if(!['standard','excursion'].includes(rideKind)||!Number.isSafeInteger(fareCents)||fareCents<0||fareCents>Math.floor(Number.MAX_SAFE_INTEGER/10000))throw Error('Invalid authoritative fare');
 let surchargeCents=0;
 const validRate=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000;
 if(rideKind==='standard'&&method==='square'&&fundingType==='credit'&&policy.standardSurchargeEnabled===true&&eligibility?.providerSupported===true&&eligibility?.fundingVerified===true&&eligibility?.disclosureReady===true&&eligibility?.rulesVerified===true&&[policy.standardRateBps,eligibility.legalCapBps,eligibility.networkCapBps].every(validRate)&&Number.isSafeInteger(eligibility.actualCostCapCents)&&eligibility.actualCostCapCents>=0){
  const rate=Math.min(200,policy.standardRateBps,eligibility.legalCapBps,eligibility.networkCapBps);
  surchargeCents=Math.min(Math.floor(fareCents*rate/10000),eligibility.actualCostCapCents);
 }
 return {fareCents,surchargeCents,totalCents:fareCents+surchargeCents};
}
