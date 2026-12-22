// Owner-approved hourly travel fee: pickup distance from headquarters only.
// The standard-ride itinerary mileage waiver does not apply to excursions.
export const EXCURSION_TRAVEL_FEE_POLICY='pickup_only';
const whole=n=>Number.isSafeInteger(n)&&n>=0;
const miles=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
export function excursionPickupFee({mode=EXCURSION_TRAVEL_FEE_POLICY,pickupDistanceMiles}={}){
 if(mode!==EXCURSION_TRAVEL_FEE_POLICY||!miles(pickupDistanceMiles))throw Error('Approved hourly travel fee rule and verified pickup distance required');
 return pickupDistanceMiles>15?2000:pickupDistanceMiles>10?1000:0;
}
export function createExcursionPricing({mode=EXCURSION_TRAVEL_FEE_POLICY,resolveRoute,highDemandWindows}={}){
 if(mode!==EXCURSION_TRAVEL_FEE_POLICY||typeof resolveRoute!=='function'||!Array.isArray(highDemandWindows)||highDemandWindows.some(w=>typeof w?.venueId!=='string'||!w.venueId||!whole(w.fromMs)||!whole(w.toMs)||w.toMs<=w.fromMs))throw Error('Approved pricing policy and trusted route service required');
 return async({draft,actor,env,now})=>{
  if(!whole(now)||!whole(draft?.pickupMs)||draft.pickupMs<=now)throw Error('Future pickup required');
  const facts=await resolveRoute({draft,actor,env});
  if(facts?.verified!==true||!Array.isArray(facts.venueIds)||facts.venueIds.some(id=>typeof id!=='string'||!id))throw Error('Verified route required');
  // Classify by server-resolved venue identity and policy window, not rider text.
  const highDemand=highDemandWindows.some(w=>draft.pickupMs>=w.fromMs&&draft.pickupMs<w.toMs&&facts.venueIds.includes(w.venueId));
  return {highDemand,pickupFeeCents:excursionPickupFee({mode,pickupDistanceMiles:facts.pickupDistanceMiles}),...(Number.isSafeInteger(facts.pickupTravelMinutes)&&facts.pickupTravelMinutes>=0&&facts.pickupTravelMinutes<=180?{pickupTravelMinutes:facts.pickupTravelMinutes}:{})};
 };
}
