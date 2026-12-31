import {sharedPaymentView} from './shared-payment-view.mjs';
// Read-only internal financial view. The authenticated Admin gateway must authorize
// callers before invoking it. Never publish this data via a public KV projection.
// These are operational booking records, not bank/Square payout or accounting totals.
const whole=x=>Number.isSafeInteger(x)&&x>=0;
const valid=x=>typeof x==='string'&&x.trim().length>0;
const safeAdd=(a,b)=>{const n=a+b;if(!whole(n))throw Error('Financial total overflow');return n};
function amount(x,flags){
 if(x===undefined||x===null)return 0;
 if(!whole(x)){flags.add('invalid_financial_record');return 0}
 return x;
}
function intent(row,prefix){
 if(!row[prefix+'_state'])return null;
 const data=JSON.parse(row[prefix+'_intent']);
 return {state:row[prefix+'_state'],reference:row[prefix+'_ref'],amountCents:data.amountCents};
}
function summarize(row){
 const b=JSON.parse(row.record),flags=new Set();
 if(b.sharedPaymentVersion)flags.add('shared_payment_requires_integrated_view');
 const kind=b.kind==='standard'?'standard':'excursion';
 const tracked=kind==='excursion'||b.fareCents!==undefined;
 const reservation=intent(row,'reservation'),balance=intent(row,'balance');
 const paid=amount(b.paidCents,flags),refunded=amount(b.refundedCents,flags);
 const disposition=row.disposition;
 const failedReservation=['refund_pending','refunded'].includes(disposition);
 let received=paid;
 // Failed confirmation records the actual provider charge in the disposition
 // even though no booking deposit was applied.
 if(failedReservation){
  const charge=amount(row.disposition_amount,flags);
  if(paid!==0)flags.add('reservation_disposition_conflict');
  received=Math.max(paid,charge);
 }
 let refundDue=amount(b.refundDueCents,flags);
 if(failedReservation&&row.refund_state!=='completed'&&b.refundStatus!=='completed')refundDue=Math.max(refundDue,amount(row.disposition_amount,flags));
 if(row.refund_state==='review')flags.add('refund_requires_review');
 if(failedReservation&&!row.refund_state)flags.add('refund_queue_missing');
 if(b.refundStatus==='pending'&&b.paymentMethod==='square'&&!row.refund_state)flags.add('refund_queue_missing');
 if(row.refund_state==='completed'&&(b.refundStatus!=='completed'||refundDue!==0||refunded!==6000))flags.add('refund_record_mismatch');
 if(b.refundStatus==='pending'&&b.paymentMethod!=='square')flags.add('manual_refund_review');
 if(refunded>received)flags.add('refund_exceeds_recorded_receipts');
 let outstanding=0,finalFare=null;
 if(b.finalFare){
  if(whole(b.finalFare.totalCents))finalFare=b.finalFare.totalCents;else flags.add('invalid_financial_record');
  if(kind==='standard'&&(b.finalFare.surchargeCents!==0||finalFare!==b.fareCents))flags.add('standard_fare_mismatch');
 }
 if(kind==='standard'&&b.status==='completed'&&['awaiting_payment','venue_balance_due'].includes(b.paymentStatus)){
  outstanding=amount(b.finalFare?.totalCents,flags);
  if(outstanding===0||paid!==0)flags.add('standard_balance_mismatch');
 }else if(kind==='excursion'&&b.status==='awaiting_balance'){
  outstanding=amount(b.finalFare?.balanceCents,flags);
  if(outstanding===0||finalFare===null||finalFare-paid!==outstanding)flags.add('excursion_balance_mismatch');
 }
 // A verified charge not yet applied is not a second collectible balance.
 let unapplied=0;
 for(const [purpose,p] of [['reservation',reservation],['balance',balance]]){
  if(!p)continue;
  const expected=purpose==='reservation'?(row.disposition_ref||b.reservationReference):b.finalPaymentReference;
  const validAmount=amount(p.amountCents,flags);
  if(!validAmount)flags.add('invalid_financial_record');
  if(p.state==='prepared'||p.state==='submitted')flags.add('square_'+purpose+'_'+p.state);
  else if(p.state==='verified'){
   if(!valid(p.reference))flags.add('square_'+purpose+'_reference_missing');
   if(!expected||expected!==p.reference){unapplied=safeAdd(unapplied,validAmount);flags.add('square_'+purpose+'_unapplied')}
   else if(purpose==='reservation'&&validAmount!==6000)flags.add('square_reservation_amount_mismatch');
   else if(purpose==='balance'&&(kind==='standard'?validAmount!==paid:validAmount!==paid-6000))flags.add('square_balance_amount_mismatch');
  }else flags.add('unknown_square_intent_state');
 }
 if(kind==='standard'&&tracked&&b.paymentStatus==='paid'&&paid>0){
  if(row.settlement_ref!==b.finalPaymentReference||row.settlement_method!==b.paymentMethod||row.settlement_amount!==paid||finalFare!==paid)flags.add('settlement_record_mismatch');
 }
 if(b.paymentMethod==='square'&&paid>0){
  if(kind==='excursion'&&(!reservation||reservation.state!=='verified'||reservation.reference!==b.reservationReference))flags.add('square_reservation_verification_missing');
  if(b.finalPaymentReference&&(!balance||balance.state!=='verified'||balance.reference!==b.finalPaymentReference))flags.add('square_balance_verification_missing');
 }
 if(failedReservation&&(!reservation||reservation.state!=='verified'||reservation.reference!==row.disposition_ref))flags.add('square_disposition_verification_missing');
 const reservationDue=kind==='excursion'&&b.status==='awaiting_payment'&&received===0&&refundDue===0?6000:0;
 let status='not_due';
 if(!tracked)status='untracked';
 else if(refundDue>0||row.refund_state==='pending'||row.refund_state==='review')status='refund_pending';
 else if(b.refundStatus==='completed')status='refunded';
 else if(outstanding>0)status=b.payerKind==='venue'?'venue_balance_due':'balance_due';
 else if(reservationDue>0)status='reservation_due';
 else if(b.status==='completed')status='paid';
 else if(b.status==='cancelled'&&received>0)status='retained_payment';
 else if(received>0)status='deposit_received';
 // Review supersedes ordinary payment status. Do not offer collection actions
 // while a provider attempt or conflicting financial record requires resolution.
 const reviewRequired=flags.size>0;
 const feeValues=[['reservation',reservation],['balance',balance]].filter(([,p])=>p?.state==='verified').map(([purpose])=>row[purpose+'_fee']);
 const missingFeeCount=feeValues.filter(x=>!Number.isSafeInteger(x)).length;
 const knownFeeCents=feeValues.filter(Number.isSafeInteger).reduce((a,b)=>{const n=a+b;if(!Number.isSafeInteger(n))throw Error('Fee overflow');return n},0);
 return {knownFeeCents,missingFeeCount,verifiedSquarePaymentCount:feeValues.length,bookingId:row.id,revision:row.revision,rideKind:kind,rideStatus:b.status,paymentMethod:b.paymentMethod??null,status:reviewRequired?'review_required':status,underlyingStatus:status,reviewRequired,issues:[...flags],finalFareCents:finalFare,recordedReceiptsCents:received,recordedRefundsCents:refunded,refundDueCents:refundDue,recordedOutstandingCents:outstanding,reservationDueCents:reservationDue,unappliedVerifiedCents:unapplied,settledMs:b.settledMs??null};
}
// Preserve legacy reconciliation unless this exact booking has shared evidence.
function summarizeIntegrated(sql,row,now){
 const legacy=summarize(row),shared=sharedPaymentView(sql,row.id,now,{owner:true});
 if(!shared)return legacy;
 const state=shared.rideStatus;
 const underlyingStatus=shared.refundDueCents>0?'refund_pending':shared.status==='cancelled'||shared.status==='expired'?(shared.receivedCents>0?'retained_payment':'not_due'):shared.status;
 const sharedSquare=sql.exec("SELECT reference FROM shared_square_checkouts WHERE booking_id=? AND state IN ('applied','late','refunded_late')",row.id).toArray();
 // Fee snapshots are not fabricated; retain verified legacy fees and explicitly count shared receipts awaiting fee data.
 return {...legacy,underlyingStatus,status:shared.reviewRequired?'review_required':underlyingStatus,reviewRequired:shared.reviewRequired,issues:shared.issues,paymentMethod:shared.paymentMethod,finalFareCents:shared.finalFareCents,recordedReceiptsCents:shared.recordedReceiptsCents,recordedRefundsCents:shared.recordedRefundsCents,refundDueCents:shared.refundDueCents,recordedOutstandingCents:shared.recordedOutstandingCents,reservationDueCents:shared.reservationDueCents,unappliedVerifiedCents:shared.unappliedSquareCents,tipCents:shared.tipCents,verifiedSquarePaymentCount:legacy.verifiedSquarePaymentCount+sharedSquare.length,missingFeeCount:legacy.missingFeeCount+sharedSquare.length};
}
const summarizeFor=(sql,row,shared,now)=>{
 const v=shared?summarizeIntegrated(sql,row,now):summarize(row);
 if(JSON.parse(row.record).payerKind!=='venue')return v;
 const a=sql.exec('SELECT state,allocated_cents FROM venue_invoice_allocations WHERE booking_id=?',row.id).toArray()[0];
 if(!a)return v;
 if(a.state==='paid'&&a.allocated_cents===v.finalFareCents&&!v.reviewRequired)return {...v,status:'venue_paid',underlyingStatus:'venue_paid',recordedReceiptsCents:a.allocated_cents,recordedOutstandingCents:0};
 if(a.state==='review')return {...v,status:'venue_review',underlyingStatus:'venue_review',reviewRequired:true,issues:[...v.issues,'venue_invoice_review']};
 return v;
};
export function readFinancialPage(sql,{after='',limit=25,shared=false,now=Date.now()}={}){
 if(typeof after!=='string'||after.length>200||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('Invalid financial page');
 const rows=sql.exec(FINANCIAL_SELECT+' WHERE b.id>? ORDER BY b.id LIMIT ?',after,limit+1).toArray();
 const items=rows.slice(0,limit).map(row=>summarizeFor(sql,row,shared,now));
 const pageTotals={recordedReceiptsCents:0,recordedRefundsCents:0,refundDueCents:0,recordedOutstandingCents:0,reservationDueCents:0,unappliedVerifiedCents:0,reviewCount:0,knownFeeCents:0,missingFeeCount:0,verifiedSquarePaymentCount:0};
 if(shared)pageTotals.tipCents=0;
 for(const item of items){
  if(shared)pageTotals.tipCents=safeAdd(pageTotals.tipCents,item.tipCents??0);
  for(const key of ['recordedReceiptsCents','recordedRefundsCents','refundDueCents','recordedOutstandingCents','reservationDueCents','unappliedVerifiedCents'])pageTotals[key]=safeAdd(pageTotals[key],item[key]);
  if(item.reviewRequired)pageTotals.reviewCount++;
  pageTotals.knownFeeCents+=item.knownFeeCents;
  if(!Number.isSafeInteger(pageTotals.knownFeeCents))throw Error('Fee overflow');
  pageTotals.missingFeeCount+=item.missingFeeCount;
  pageTotals.verifiedSquarePaymentCount+=item.verifiedSquarePaymentCount;
 }
 return {items,pageTotals,nextCursor:rows.length>limit?items.at(-1).bookingId:null};
}

const FINANCIAL_SELECT=`SELECT b.id,b.revision,b.record,
 s.reference AS settlement_ref,s.method AS settlement_method,s.amount_cents AS settlement_amount,
 d.reference AS disposition_ref,d.disposition,d.amount_cents AS disposition_amount,
 q.state AS refund_state,
 COALESCE(r.state,CASE WHEN h.state='created' THEN 'submitted' ELSE h.state END) AS reservation_state,COALESCE(r.reference,h.payment_id) AS reservation_ref,COALESCE(r.intent,h.intent) AS reservation_intent,
 COALESCE(p.state,CASE WHEN hb.state='created' THEN 'submitted' ELSE hb.state END) AS balance_state,COALESCE(p.reference,hb.payment_id) AS balance_ref,COALESCE(p.intent,hb.intent) AS balance_intent,
 rf.fee_cents AS reservation_fee,pf.fee_cents AS balance_fee
 FROM booking_state b
 LEFT JOIN standard_payment_settlements s ON s.booking_id=b.id
 LEFT JOIN reservation_payment_dispositions d ON d.booking_id=b.id
 LEFT JOIN refund_queue q ON q.booking_id=b.id
 LEFT JOIN charge_intents r ON r.booking_id=b.id AND r.purpose='reservation'
 LEFT JOIN hosted_checkout_intents h ON h.booking_id=b.id
 LEFT JOIN charge_intents p ON p.booking_id=b.id AND p.purpose='balance'
 LEFT JOIN hosted_balance_intents hb ON hb.booking_id=b.id
 LEFT JOIN square_fee_snapshots rf ON rf.payment_id=COALESCE(r.reference,h.payment_id) AND rf.booking_id=b.id AND rf.purpose='reservation'
 LEFT JOIN square_fee_snapshots pf ON pf.payment_id=COALESCE(p.reference,hb.payment_id) AND pf.booking_id=b.id AND pf.purpose='balance'
`;
// Single booking only; caller must authorize access before reading.
export function readDriverPayment(sql,id,{shared=false,now=Date.now()}={}){
 if(!valid(id)||id.length>200)throw Error('Invalid booking');
 const row=sql.exec(FINANCIAL_SELECT+' WHERE b.id=?',id).toArray()[0];
 if(!row)return null;
 const v=summarizeFor(sql,row,shared,now);
 return Object.fromEntries(['bookingId','revision','rideKind','rideStatus','paymentMethod','status','reviewRequired','finalFareCents','recordedReceiptsCents','recordedRefundsCents','refundDueCents','recordedOutstandingCents','reservationDueCents'].map(k=>[k,v[k]]));
}

// Rider-facing receipt/status. Never expose operator identity, provider references,
// internal review reasons, or another booking. Ownership is checked by the gateway.
export function readRiderPayment(sql,id,options={}){
 if(options.shared){const view=sharedPaymentView(sql,id,options.now??Date.now());if(view)return view}
 const v=readDriverPayment(sql,id,options);
 if(!v)return null;
 if(v.status.startsWith('venue_')||sql.exec("SELECT record FROM booking_state WHERE id=?",id).toArray().some(row=>JSON.parse(row.record).payerKind==='venue'))return {bookingId:v.bookingId,revision:v.revision,rideKind:v.rideKind,status:'not_due',paymentMethod:null,finalFareCents:null,receivedCents:null,refundedCents:null,balanceDueCents:0,reservationDueCents:0,refundDueCents:0,receiptAvailable:false};
 const review=v.reviewRequired||v.status==='untracked';
 return {bookingId:v.bookingId,revision:v.revision,rideKind:v.rideKind,status:v.status,
  paymentMethod:v.paymentMethod,finalFareCents:review?null:v.finalFareCents,
  receivedCents:review?null:v.recordedReceiptsCents,refundedCents:review?null:v.recordedRefundsCents,
  balanceDueCents:review?null:v.recordedOutstandingCents,reservationDueCents:review?null:v.reservationDueCents,
  refundDueCents:review?null:v.refundDueCents,
  receiptAvailable:!review&&v.status==='paid'&&v.rideStatus==='completed'&&v.finalFareCents!==null&&v.recordedReceiptsCents===v.finalFareCents&&v.recordedRefundsCents===0};
}
