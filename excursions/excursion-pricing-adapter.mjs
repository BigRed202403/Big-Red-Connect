// Existing travel-fairness policy extracted for hourly service. The owner must
// select how the standard-ride mileage waiver applies; there is no default.
const whole=n=>Number.isSafeInteger(n)&&n>=0;
const miles=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
export function excursionPickupFee({mode,pickupDistanceMiles,plannedMiles}={}){
 if(!['pickup_only','route_waiver'].includes(mode)||!miles(pickupDistanceMiles))throw Error('Approved travel fee rule and verified pickup distance required');
 if(mode==='route_waiver'&&!miles(plannedMiles))throw Error('Verified itinerary mileage required');
 if(mode==='route_waiver'&&plannedMiles>20)return 0;
 return pickupDistanceMiles>15?2000:pickupDistanceMiles>10?1000:0;
}
export function createExcursionPricing({mode,resolveRoute,highDemandWindows}={}){
 if(!['pickup_only','route_waiver'].includes(mode)||typeof resolveRoute!=='function'||!Array.isArray(highDemandWindows)||highDemandWindows.some(w=>typeof w?.venueId!=='string'||!w.venueId||!whole(w.fromMs)||!whole(w.toMs)||w.toMs<=w.fromMs))throw Error('Approved pricing policy and trusted route service required');
 return async({draft,actor,env,now})=>{
  if(!whole(now)||!whole(draft?.pickupMs)||draft.pickupMs<=now)throw Error('Future pickup required');
  const facts=await resolveRoute({draft,actor,env});
  if(facts?.verified!==true||!Array.isArray(facts.venueIds)||facts.venueIds.some(id=>typeof id!=='string'||!id))throw Error('Verified route required');
  // Classify by server-resolved venue identity and policy window, not rider text.
  const highDemand=highDemandWindows.some(w=>draft.pickupMs>=w.fromMs&&draft.pickupMs<w.toMs&&facts.venueIds.includes(w.venueId));
  return {highDemand,pickupFeeCents:excursionPickupFee({mode,pickupDistanceMiles:facts.pickupDistanceMiles,plannedMiles:facts.plannedMiles})};
 };
}
