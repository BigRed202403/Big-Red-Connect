import {quote} from './domain.mjs';
import {reconcilePaymentHistory} from './shared-payment-reconciliation.mjs';
const rows=(sql,q,...args)=>{const c=sql.exec(q,...args);return typeof c.toArray==='function'?c.toArray():[...c]};
const first=(sql,q,...args)=>rows(sql,q,...args)[0];
const cents=v=>Number.isSafeInteger(v)&&v>=0;
const ref=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=200;
const method=v=>v==='cashapp'?'cash_app':v;
const requireThat=(v,msg)=>{if(!v)throw Error(msg)};
const methods=['square','cash','cash_app','venmo'];
// This adapter is internal. Read in the same SQLite coordinator transaction as
// writes, not from public KV, browser values or a caller-supplied fare.
export function readCoordinatorPaymentHistory(sql,bookingId,now,consumingAttempt=null){
 requireThat(ref(bookingId)&&cents(now),'Invalid payment context');
 const row=first(sql,'SELECT * FROM booking_state WHERE id=?',bookingId);
 if(!row)return null;
 const b=JSON.parse(row.record),standard=b.kind==='standard';
 requireThat(b.id===bookingId&&cents(row.revision),'Invalid booking history');
 if(standard&&b.payerKind==='venue')return {bookingId,revision:row.revision,tracked:false,collectibleCents:0};
 if(standard&&b.fareCents===undefined)return {bookingId,revision:row.revision,tracked:false,collectibleCents:0};
 const fareCents=standard?b.fareCents:(b.finalFare?.totalCents??quote({elapsedMs:b.durationMinutes*60000,minimum:b.minimum,pickupFeeCents:b.pickupFeeCents}).totalCents);
 const terms={fareCents,reservationRequiredCents:standard?(b.reservationRequiredCents??0):6000};
 requireThat(cents(fareCents)&&(!standard||!b.finalFare||(b.finalFare.totalCents===fareCents&&b.finalFare.surchargeCents===0)),'Invalid financial terms');
 const intents={};
 for(const purpose of ['reservation','balance']){
  const saved=first(sql,'SELECT * FROM charge_intents WHERE booking_id=? AND purpose=?',bookingId,purpose);
  const table=purpose==='reservation'?'hosted_checkout_intents':'hosted_balance_intents';
  const hosted=first(sql,'SELECT * FROM '+table+' WHERE booking_id=?',bookingId);
  requireThat(!(saved&&hosted),'Conflicting provider channels');
  const p=saved??hosted;
  if(p)intents[purpose]={state:p.state,reference:saved?p.reference:p.payment_id,amountCents:JSON.parse(p.intent).amountCents};
 }
 const legacyReceipts=[],refunds=[],issues=new Set();
 const sharedCheckouts=rows(sql,'SELECT * FROM shared_square_checkouts WHERE booking_id=?',bookingId);
 for(const p of sharedCheckouts)if(!['applied','refunded_late','closed'].includes(p.state)&&p.attempt_id!==consumingAttempt)issues.add(p.state==='late'?'late_square_receipt_requires_review':'shared_square_checkout_requires_reconciliation');
 const disposition=first(sql,'SELECT * FROM reservation_payment_dispositions WHERE booking_id=?',bookingId);
 const settlement=first(sql,'SELECT * FROM '+(standard?'standard_payment_settlements':'excursion_balance_settlements')+' WHERE booking_id=?',bookingId);
 const queue=first(sql,'SELECT * FROM refund_queue WHERE booking_id=?',bookingId);
 const failed=!!disposition&&['refund_pending','refunded'].includes(disposition.disposition);
 const legacyAdd=(reference,tender,purpose,amountCents)=>{
  requireThat(ref(reference)&&methods.includes(tender)&&cents(amountCents)&&amountCents>0,'Invalid legacy receipt');
  const claim=first(sql,'SELECT booking_id FROM payment_references WHERE reference=?',reference);
  requireThat(claim?.booking_id===bookingId,'Missing or conflicting legacy reference claim');
  if(tender==='square'){
   const p=intents[purpose==='reservation'?'reservation':'balance'];
   requireThat(p?.state==='verified'&&p.reference===reference&&p.amountCents===amountCents,'Missing verified Square receipt');
  }
  legacyReceipts.push({reference,method:tender,purpose,amountCents,verified:true});
 };
 if(disposition){
  requireThat(!standard&&disposition.amount_cents===6000&&['confirmed','refund_pending','refunded'].includes(disposition.disposition),'Invalid reservation disposition');
  requireThat(failed?!b.reservationReference:(b.reservationReference===disposition.reference&&b.paymentMethod==='square'),'Reservation disposition mismatch');
  legacyAdd(disposition.reference,'square','reservation',6000);
 }else if(b.reservationReference){
  requireThat(!standard&&b.paymentMethod!=='square','Missing reservation disposition');
  legacyAdd(b.reservationReference,method(b.paymentMethod),'reservation',6000);
 }
 if(settlement){
  requireThat(settlement.reference===b.finalPaymentReference&&method(settlement.method)===method(b.paymentMethod),'Settlement record mismatch');
  legacyAdd(settlement.reference,method(settlement.method),'fare',settlement.amount_cents);
 }else if(b.finalPaymentReference&&!b.sharedPaymentVersion)throw Error('Missing legacy settlement record');
 // Do not reinterpret any unresolved, prepared or un-applied provider attempt
 // as another collectible obligation.
 for(const [purpose,p] of Object.entries(intents)){
  if(p.state!=='verified'||!legacyReceipts.some(r=>r.reference===p.reference&&r.method==='square'&&r.purpose===(purpose==='reservation'?'reservation':'fare')))issues.add('provider_requires_reconciliation');
 }
 if(queue){
  requireThat(disposition&&queue.payment_id===disposition.reference,'Refund obligation mismatch');
  if(queue.state==='completed'){
   const p=first(sql,'SELECT * FROM reservation_refunds WHERE payment_id=?',queue.payment_id);
   requireThat(p?.booking_id===bookingId&&p.state==='COMPLETED'&&ref(p.refund_ref)&&b.refundedCents===6000&&b.refundStatus==='completed'&&b.refundDueCents===0,'Missing authoritative refund evidence');
   refunds.push({method:'square',reference:p.refund_ref,paymentReference:queue.payment_id,amountCents:6000,verified:true});
  }else issues.add('refund_requires_reconciliation');
 }
 const lateRefunds=[];
 for(const row of rows(sql,'SELECT * FROM shared_payment_refunds WHERE booking_id=?',bookingId)){
  const entry=JSON.parse(row.payload),r=entry.refund;requireThat(r.reference===row.reference&&r.paymentReference===row.payment_reference,'Refund record mismatch');
  if(entry.late===true){requireThat(r.verified===true&&r.method==='square'&&cents(r.amountCents)&&r.amountCents>0&&sharedCheckouts.some(p=>['late','refunded_late'].includes(p.state)&&p.reference===r.paymentReference),'Late refund evidence mismatch');lateRefunds.push(r)}else refunds.push(r);
 }
 if(b.refundStatus==='pending'||(b.refundDueCents??0)>0)issues.add('refund_requires_reconciliation');
 requireThat((b.refundedCents??0)===refunds.reduce((n,r)=>n+r.amountCents,0),'Refund total mismatch');
 const receipts=rows(sql,'SELECT payload FROM shared_payment_receipts WHERE booking_id=? ORDER BY rowid',bookingId).map(r=>JSON.parse(r.payload).receipt);
 // Store guards reject live cross-ledger overlap. Reconciliation also checks
 // raw identity and method instead of trusting method-qualified reference keys.
 for(const r of receipts.filter(r=>r.method==='square'))requireThat(sharedCheckouts.some(p=>p.state==='applied'&&p.reference===r.reference&&JSON.parse(p.intent).amountCents===r.amountCents&&(p.purpose==='reservation'?'reservation':'fare')===r.purpose),'Missing shared Square evidence');
 let unappliedSquareCents=0;
 for(const p of sharedCheckouts.filter(p=>['late','refunded_late'].includes(p.state))){const amount=JSON.parse(p.intent).amountCents,returned=lateRefunds.filter(r=>r.paymentReference===p.reference).reduce((n,r)=>n+r.amountCents,0);requireThat(cents(amount)&&cents(returned)&&returned<=amount&&(p.state==='refunded_late')===(returned===amount),'Late refund total mismatch');unappliedSquareCents+=amount-returned;requireThat(cents(unappliedSquareCents),'Late receipt overflow')}
 const result=reconcilePaymentHistory({terms,legacyReceipts,receipts,refunds});
 const applied=result.grossCollectedCents-result.tipCents-(failed?6000:0);
 requireThat((b.tipCents??0)===result.tipCents,'Booking tip total mismatch');
 if(b.reservationPaidCents!==undefined)requireThat(b.reservationPaidCents===result.reservationPaidCents+refunds.filter(r=>receipts.some(p=>p.reference===r.paymentReference&&p.purpose==='reservation')).reduce((n,r)=>n+r.amountCents,0),'Booking reservation total mismatch');
 requireThat(cents(b.paidCents)&&applied===b.paidCents,'Booking receipt total mismatch');
 const terminal=['cancelled','expired'].includes(b.status)||b.refundStatus==='completed'||failed;
 if(!terminal&&['awaiting_balance','completed'].includes(b.status)){
  requireThat(b.finalFare?.totalCents===fareCents,'Final fare missing');
  if(!standard)requireThat(b.finalFare.balanceCents===result.balanceCents,'Final balance mismatch');
  else requireThat(b.paymentStatus===(result.balanceCents?'awaiting_payment':'paid'),'Standard payment status mismatch');
 }
 const hold=(standard&&b.status==='confirmed'||!standard&&b.status==='awaiting_payment')?first(sql,'SELECT * FROM reservations WHERE id=?',bookingId):null;
 const reservationOpen=standard?b.status==='confirmed'&&terms.reservationRequiredCents>0&&hold?.state==='confirmed'&&cents(hold.start_ms)&&now<hold.start_ms: b.status==='awaiting_payment'&&b.driverApproved===true&&cents(b.holdExpiresMs)&&b.holdExpiresMs>now&&hold?.state==='hold'&&hold.expires_ms===b.holdExpiresMs;
 if(!standard&&b.status==='awaiting_payment'&&b.sharedPaymentVersion&&result.reservationPaidCents>0&&!reservationOpen)issues.add('reservation_hold_requires_refund_review');
 const balanceOpen=standard?b.status==='completed'&&b.paymentStatus==='awaiting_payment':b.status==='awaiting_balance';
 const collectibleCents=terminal||issues.size?0:reservationOpen?Math.min(result.balanceCents,result.reservationOutstandingCents):balanceOpen?result.balanceCents:0;
 return {bookingId,revision:row.revision,tracked:true,terms,legacyReceipts,receipts,refunds,summary:result,issues:[...issues],reviewRequired:issues.size>0,collectibleCents,terminal,reservationOpen,balanceOpen,unappliedSquareCents,lateRefunds,tipOpen:!terminal&&!issues.size&&(['awaiting_balance','completed'].includes(b.status))};
}
