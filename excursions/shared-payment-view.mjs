import {readCoordinatorPaymentHistory} from './coordinator-payment-history.mjs';
// An open approval is a collection fence even after the rider link expires.
export function readAlternatePaymentApproval(sql,id){
 const row=sql.exec('SELECT approval FROM alternate_payment_approvals WHERE booking_id=?',id).toArray()[0];
 return row?JSON.parse(row.approval):null;
}
export function alternatePaymentProjection(approval,h,now,{owner=false,destinations={}}={}){
 if(!approval)return null;
 const active=h?.tracked===true&&!h.reviewRequired&&!h.terminal&&h.revision===approval.revision&&h.collectibleCents===approval.amountCents&&now<approval.expiresMs&&(approval.purpose==='reservation'?h.reservationOpen:h.balanceOpen);
 return {state:active?'approved':'review_required',purpose:approval.purpose,method:approval.method,amountCents:approval.amountCents,expiresMs:approval.expiresMs,revision:approval.revision,...(!owner&&active&&destinations[approval.method]?{url:destinations[approval.method]}:{})};
}
// An authoritative per-booking snapshot, not a payout report. Only the owner
// variant includes raw receipt references needed to identify a refund.
export function sharedPaymentView(sql,id,now,{owner=false,force=false,alternateEnabled=false,alternateDestinations={}}={}){
 const row=sql.exec('SELECT record FROM booking_state WHERE id=?',id).toArray()[0];if(!row)return null;
 const b=JSON.parse(row.record);
 if(!force&&!b.sharedPaymentVersion&&b.reservationRequiredCents===undefined&&!sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',id).toArray().length)return null;
 const h=readCoordinatorPaymentHistory(sql,id,now);if(!h?.tracked)return null;
 const alternatePayment=alternatePaymentProjection(readAlternatePaymentApproval(sql,id),alternateEnabled?h:null,now,{owner,destinations:alternateDestinations});
 const s=h.summary,standard=b.kind==='standard';
 const receipts=[...h.legacyReceipts,...h.receipts],methods=[...new Set(receipts.filter(r=>r.purpose!=='tip').map(r=>r.method))];
 const refundDueCents=b.refundDueCents??0;
 const status=h.reviewRequired?'review_required':h.terminal?(b.refundStatus==='completed'?'refunded':b.status):h.reservationOpen&&s.reservationOutstandingCents>0?'reservation_due':h.balanceOpen&&s.balanceCents>0?'balance_due':b.status==='completed'&&s.balanceCents===0?'paid':s.farePaidCents>0?'deposit_received':'not_due';
 const finalFareCents=b.finalFare?.totalCents??null;
 const reservationDueCents=h.reservationOpen&&!h.reviewRequired&&!h.terminal?Math.min(s.reservationOutstandingCents,s.balanceCents):0;
 const balanceDueCents=h.balanceOpen&&!h.reviewRequired&&!h.terminal?s.balanceCents:0;
 const base={bookingId:id,revision:h.revision,rideKind:standard?'standard':'excursion',status,paymentMethod:methods.length>1?'mixed':methods[0]??null,finalFareCents,receivedCents:s.farePaidCents,refundedCents:s.refundedCents,reservationPaidCents:s.reservationPaidCents,reservationDueCents,balanceDueCents,refundDueCents,tipCents:s.tipCents,receiptAvailable:!h.reviewRequired&&!h.terminal&&status==='paid'&&finalFareCents!==null&&s.farePaidCents===finalFareCents&&s.refundedCents===0};
 if(!owner){
  const attempt=sql.exec("SELECT purpose,state FROM shared_square_checkouts WHERE booking_id=? AND state IN ('prepared','submitted','created','closing') LIMIT 1",id).toArray()[0];
  return {...base,...(alternatePayment?{alternatePayment}:{}),sharedCheckoutAvailable:!alternatePayment&&(!!attempt||reservationDueCents>0||balanceDueCents>0)};
 }
 // Pre-trip planning amount only; leave collection limits and rider projection unchanged.
 const estimatedAfterReservationCents=!standard&&!h.terminal&&!h.reviewRequired&&finalFareCents===null?Math.max(0,s.balanceCents-s.reservationOutstandingCents):null;
 return {...base,alternateApprovalAvailable:alternateEnabled,...(alternatePayment?{alternatePayment}:{}),estimatedAfterReservationCents,rideStatus:b.status,...(!standard&&b.status==='awaiting_payment'&&Number.isSafeInteger(b.holdExpiresMs)&&now>=b.holdExpiresMs?{holdExpired:true}:{}),reviewRequired:h.reviewRequired,issues:h.issues,recordedReceiptsCents:s.grossCollectedCents-s.tipCents,recordedRefundsCents:s.refundedCents,recordedOutstandingCents:balanceDueCents,collectibleCents:h.collectibleCents,unappliedSquareCents:h.unappliedSquareCents,receipts:receipts.map(({reference,method,purpose,amountCents})=>({reference,method,purpose,amountCents,refundedCents:h.refunds.filter(r=>r.paymentReference===reference).reduce((n,r)=>n+r.amountCents,0)}))};
}
