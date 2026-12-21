import {POLICY,minimumMinutes,quote} from './domain.mjs';
import {requestExcursion} from './lifecycle.mjs';
// Isolated preview only. Actual pickup fee and high-demand classification
// must be independently recomputed by the trusted booking service.
export function riderPreview(draft,{highDemand=false,pickupFeeCents,nowMs}={}){
 if(!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(draft?.pickupMs)||draft.pickupMs<=nowMs)throw new Error('Choose a future pickup');
 if(!Number.isSafeInteger(pickupFeeCents)||pickupFeeCents<0)throw new Error('Pickup fee estimate required');
 const booking=requestExcursion({id:'preview',pickupMs:draft.pickupMs,durationMinutes:draft.durationMinutes,passengers:draft.passengers,capacity:4,highDemand,pickupFeeCents,itinerary:draft.itinerary});
 const estimated=quote({elapsedMs:booking.durationMinutes*60000,minimum:booking.minimum,pickupFeeCents,paidCents:POLICY.reservationCents});
 return {minimumMinutes:minimumMinutes(highDemand),hourlyCents:POLICY.hourlyCents,reservationCents:POLICY.reservationCents,estimatedTotalCents:estimated.totalCents,estimatedAfterReservationCents:estimated.balanceCents,pickupFeeCents,publicEnabled:false};
}
export function riderRequestPayload(draft,acknowledged){
 if(acknowledged!==true)throw new Error('Review and acknowledge the excursion terms');
 const {pickupMs,durationMinutes,passengers,itinerary}=draft;
 return {pickupMs,durationMinutes,passengers,itinerary:{type:itinerary.type,pickup:itinerary.pickup,dropoff:itinerary.dropoff,description:itinerary.description},policyVersion:POLICY.version,acknowledged:true};
}
export const riderTerms=Object.freeze([
 'Private vehicle: $60 per hour; additional billable time rounds up in 15-minute increments.',
 'One-hour minimum, or two hours for designated high-demand excursions. The confirmed minimum applies if the trip ends early.',
 'A $60 electronic reservation payment is requested only after driver review and is credited toward the fare.',
 'Billing begins at scheduled pickup if the driver is present, otherwise when the driver is available, and ends at final drop-off.',
 'Traffic, queues, waiting and stops are billable. Admission and parking are the rider’s responsibility. Any applicable pickup fee is shown separately.',
 'Big Red Connect absorbs card processing fees; no separate card processing surcharge applies.',
 'Extensions require driver approval and dispatch availability.',
 'Cancel at least 24 hours before pickup for a full reservation refund. Later cancellations or no-shows forfeit the reservation payment. Driver cancellation receives a full refund.',
 'A no-show may be declared after 15 minutes of waiting.'
]);
