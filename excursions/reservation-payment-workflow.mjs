import {CONSENT_VERSION} from './payment-consent.mjs';
// Internal sandbox workflow. beginEligible must atomically validate ownership,
// current hold, dispatch eligibility and create the durable attempt.
// finalize must atomically consume a verified payment and confirm the booking;
// if confirmation is no longer possible it must record a refund/review obligation.
// Neither operation is yet wired to production.
export function createReservationPaymentWorkflow({beginEligible,attempts,square,recordConsent,payments,finalize,now=Date.now}){
 if(![beginEligible,recordConsent,finalize].every(x=>typeof x==='function')||!attempts||!square||!payments)throw Error('Trusted workflow services required');
 return async function submit(input){
  const {bookingId,riderId,sourceToken,consentVersion,explicitConsent}=input;
  if(explicitConsent!==true||consentVersion!==CONSENT_VERSION||typeof sourceToken!=='string'||!sourceToken.trim())throw Error('Explicit consent required');
  const context=await beginEligible({bookingId,riderId,consentVersion,explicitConsent,nowMs:now()});
  if(!context||context.bookingId!==bookingId||context.riderId!==riderId||!context.customerId||!context.attemptId||!context.cardCreationKey)throw Error('Reservation unavailable');
  const {attemptId,customerId,cardCreationKey}=context;
  const row=attempts.get(bookingId);
  if(!row||row.attempt_id!==attemptId||row.rider_id!==riderId||row.state!=='started')throw Error('Attempt unavailable');
  const advance=(from,to,value)=>attempts.advance({bookingId,attemptId,from,to,value});
  const card=await square.createCard({sourceToken,customerId,idempotencyKey:cardCreationKey,authorized:true});
  if(card?.customerId!==customerId||!card.id)throw Error('Card not verified');
  advance('started','card_verified',card.id);
  const consent=await recordConsent({bookingId,riderId,customerId,cardId:card.id,attemptId,version:consentVersion,explicitConsent:true,cardVerified:true,acceptedMs:context.acceptedMs});
  if(!consent?.id)throw Error('Consent not recorded');
  advance('card_verified','consent_recorded',consent.id);
  const payment=await payments.charge({bookingId,purpose:'reservation'});
  if(payment?.state!=='verified'||payment.intent?.bookingId!==bookingId||payment.intent?.purpose!=='reservation'||payment.intent?.amountCents!==6000||payment.intent?.customerId!==customerId||payment.intent?.cardId!==card.id||payment.intent?.consentId!==consent.id||!payment.reference)throw Error('Reservation payment not verified');
  advance('consent_recorded','payment_verified',payment.reference);
  const result=await finalize({bookingId,attemptId,paymentReference:payment.reference});
  if(result?.confirmed!==true)return {confirmed:false};
  advance('payment_verified','confirmed');
  return {confirmed:true};
 };
}
