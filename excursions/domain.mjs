// Isolated domain logic; not wired to any production route.
export const POLICY = Object.freeze({
  version: "2026-12-17", publicEnabled: false, hourlyCents: 6000,
  reservationCents: 6000, incrementMinutes: 15, minimumMinutes: 60,
  highDemandMinimumMinutes: 120, cancellationHours: 24,
  noShowMinutes: 15, holdMinutes: 60, alertMinutes: Object.freeze([15,5,0])
});
function integer(n, name, min=0) {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError(name);
  return n;
}
export function minimumMinutes(highDemand=false) {
  return highDemand ? POLICY.highDemandMinimumMinutes : POLICY.minimumMinutes;
}
export function quote({elapsedMs, minimum=POLICY.minimumMinutes, pickupFeeCents=0, paidCents=0}) {
  integer(elapsedMs,"elapsedMs"); integer(minimum,"minimum",1);
  integer(pickupFeeCents,"pickupFeeCents"); integer(paidCents,"paidCents");
  const increments = Math.ceil(Math.max(elapsedMs/60000,minimum)/POLICY.incrementMinutes);
  const billableMinutes = increments*POLICY.incrementMinutes;
  const hourlyFareCents = billableMinutes*POLICY.hourlyCents/60;
  const totalCents = hourlyFareCents+pickupFeeCents;
  integer(totalCents,"totalCents");
  return {billableMinutes,hourlyFareCents,totalCents,paidCents,
    balanceCents:Math.max(0,totalCents-paidCents),
    overpaymentCents:Math.max(0,paidCents-totalCents)};
}
export function billingStart(scheduledMs, driverPresentMs) {
  return Math.max(integer(scheduledMs,"scheduledMs"),integer(driverPresentMs,"driverPresentMs"));
}
export function elapsed(startMs,endMs) {
  integer(startMs,"startMs"); integer(endMs,"endMs");
  if(endMs<startMs) throw new RangeError("end before start");
  return endMs-startMs;
}
export function reservationRefund({reason,scheduledMs,cancelledMs,paidCents}) {
  integer(paidCents,"paidCents");
  if(reason==="driver") return paidCents;
  if(reason==="no_show") return 0;
  if(reason!=="rider") throw new RangeError("unknown cancellation reason");
  return integer(scheduledMs,"scheduledMs")-integer(cancelledMs,"cancelledMs") >= POLICY.cancellationHours*3600000 ? paidCents : 0;
}
// All arguments below must come from authenticated server-side records, never client assertions.
// This predicate does not replace atomic conflict checks, payment verification, or authorization.
export function confirmationEligible({driverApproved,dispatchClear,holdExpiresMs,nowMs,
  reservationPaidCents,paymentVerified,method,cardAuthorization,hostedCheckoutVerified,establishedCustomer,goodPaymentStanding,alternateApproved}) {
  if(!Number.isSafeInteger(holdExpiresMs)||!Number.isSafeInteger(nowMs)||nowMs>=holdExpiresMs) return false;
  if(driverApproved!==true||dispatchClear!==true||paymentVerified!==true||reservationPaidCents!==POLICY.reservationCents) return false;
  return method==="square" ? (cardAuthorization===true||hostedCheckoutVerified===true) :
    ["cashapp","venmo"].includes(method)&&establishedCustomer===true&&goodPaymentStanding===true&&alternateApproved===true;
}
export function protectedWindow({pickupMs,durationMinutes,repositionMinutes,bufferMinutes}) {
  integer(pickupMs,"pickupMs"); integer(durationMinutes,"durationMinutes",1);
  integer(repositionMinutes,"repositionMinutes"); integer(bufferMinutes,"bufferMinutes");
  const startMs=pickupMs-repositionMinutes*60000;
  const endMs=pickupMs+(durationMinutes+bufferMinutes)*60000;
  integer(startMs,"startMs"); integer(endMs,"endMs");
  return {startMs,endMs};
}
export function overlaps(a,b) {
  for(const w of [a,b]) {
    integer(w.startMs,"startMs"); integer(w.endMs,"endMs");
    if(w.endMs<=w.startMs) throw new RangeError("invalid window");
  }
  return a.startMs<b.endMs&&b.startMs<a.endMs;
}
