import {POLICY,minimumMinutes,quote,billingStart,elapsed,confirmationEligible,reservationRefund,protectedWindow} from './domain.mjs';
// Pure state transitions for isolated development. Not an API or persistence layer.
// All commands require authenticated server-side authorization, authoritative timestamps,
// verified payment records and atomic persistence with the shared dispatch guard.
const requireThat=(ok,message)=>{if(!ok)throw new Error(message)};
const whole=(n)=>Number.isSafeInteger(n)&&n>=0;
export function requestExcursion({id,pickupMs,durationMinutes,highDemand=false,passengers,capacity=4,pickupFeeCents=0,itinerary}) {
  const min=minimumMinutes(highDemand);
  requireThat(typeof id==='string'&&id.length>0&&whole(pickupMs),'invalid identity or pickup');
  requireThat(whole(durationMinutes)&&durationMinutes>=min,'minimum duration');
  requireThat(whole(passengers)&&passengers>0&&whole(capacity)&&passengers<=capacity,'capacity');
  requireThat(whole(pickupFeeCents),'pickup fee');
  requireThat(itinerary&&['destination','neighborhood','multiple','private'].includes(itinerary.type)&&typeof itinerary.pickup==='string'&&itinerary.pickup.trim()&&typeof itinerary.dropoff==='string'&&itinerary.dropoff.trim()&&typeof itinerary.description==='string'&&itinerary.description.trim(),'itinerary required');
  return {id,status:'requested',policyVersion:POLICY.version,pickupMs,durationMinutes,minimum:min,passengers,capacity,pickupFeeCents,itinerary:{...itinerary},paidCents:0};
}
export function approve(r,{nowMs,holdMinutes=POLICY.holdMinutes,repositionMinutes,bufferMinutes,dispatchClear}) {
  requireThat(r.status==='requested'&&dispatchClear===true,'approval blocked');
  requireThat(whole(nowMs)&&whole(holdMinutes)&&holdMinutes>0&&nowMs<r.pickupMs,'invalid hold');
  const window=protectedWindow({...r,repositionMinutes,bufferMinutes});
  return {...r,status:'awaiting_payment',driverApproved:true,holdExpiresMs:Math.min(r.pickupMs,nowMs+holdMinutes*60000),window};
}
export function confirm(r,{nowMs,dispatchClear,payment}) {
  requireThat(r.status==='awaiting_payment','not awaiting payment');
  requireThat(typeof payment.reference==='string'&&payment.reference.trim(),'payment reference required');
  requireThat(confirmationEligible({driverApproved:r.driverApproved,dispatchClear,holdExpiresMs:r.holdExpiresMs,nowMs,reservationPaidCents:payment.amountCents,paymentVerified:payment.verified,method:payment.method,cardAuthorization:payment.cardAuthorization,hostedCheckoutVerified:payment.hostedCheckoutVerified,establishedCustomer:payment.establishedCustomer,goodPaymentStanding:payment.goodPaymentStanding,alternateApproved:payment.alternateApproved}),'confirmation blocked');
  return {...r,status:'confirmed',paidCents:payment.amountCents,paymentMethod:payment.method,reservationReference:payment.reference,...(payment.hostedCheckoutVerified===true?{reservationChannel:'hosted_checkout'}:{})};
}
export function expire(r,nowMs) {
  requireThat(r.status==='awaiting_payment'&&whole(nowMs)&&nowMs>=r.holdExpiresMs,'hold not expired');
  return {...r,status:'expired'};
}
export function start(r,{driverPresentMs,nowMs}) {
  requireThat(r.status==='confirmed'&&whole(nowMs),'cannot start');
  const startMs=billingStart(r.pickupMs,driverPresentMs);
  requireThat(nowMs>=startMs,'billing cannot start yet');
  return {...r,status:'active',startMs};
}
export function runningFare(r,nowMs) {
  requireThat(r.status==='active','not active');
  return quote({elapsedMs:elapsed(r.startMs,nowMs),minimum:r.minimum,pickupFeeCents:r.pickupFeeCents,paidCents:r.paidCents});
}
export function finish(r,nowMs) {
  const finalFare=runningFare(r,nowMs);
  return {...r,status:finalFare.balanceCents?'awaiting_balance':'completed',endMs:nowMs,finalFare};
}
export function settle(r,{amountCents,reference,verified}) {
  requireThat(r.status==='awaiting_balance'&&verified===true&&amountCents===r.finalFare.balanceCents&&typeof reference==='string'&&reference.trim()&&reference!==r.reservationReference,'settlement blocked');
  return {...r,status:'completed',paidCents:r.paidCents+amountCents,finalPaymentReference:reference,finalFare:{...r.finalFare,paidCents:r.paidCents+amountCents,balanceCents:0}};
}
export function cancel(r,{reason,nowMs,driverPresentMs}) {
  requireThat(['requested','awaiting_payment','confirmed'].includes(r.status),'cancellation unavailable');
  requireThat(whole(nowMs),'invalid timestamp');
  if(reason==='no_show') requireThat(r.status==='confirmed'&&nowMs>=billingStart(r.pickupMs,driverPresentMs)+POLICY.noShowMinutes*60000,'no-show waiting period');
  const refundDueCents=reservationRefund({reason,scheduledMs:r.pickupMs,cancelledMs:nowMs,paidCents:r.paidCents});
  return {...r,status:'cancelled',cancelReason:reason,refundDueCents,refundStatus:refundDueCents?'pending':'not_required'};
}
