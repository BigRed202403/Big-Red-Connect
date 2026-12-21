// Pure balance calculation for verified receipts. Persistence and authorization
// belong to the coordinator; this module must not accept browser assertions.
const methods=new Set(['square','cash','cash_app','venmo']);
const cents=n=>Number.isSafeInteger(n)&&n>=0;
const key=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=200;
function add(a,b){const n=a+b;if(!cents(n))throw Error('Amount overflow');return n}
export function summarizeVerifiedPayments({fareCents,reservationRequiredCents=0,receipts=[]}={}){
 if(!cents(fareCents)||!cents(reservationRequiredCents)||reservationRequiredCents>fareCents||!Array.isArray(receipts))throw Error('Invalid fare terms');
 const seen=new Set();let paid=0,tips=0,reserved=0;
 for(const r of receipts){
  if(!r||r.verified!==true||!methods.has(r.method)||!key(r.reference)||!cents(r.amountCents)||r.amountCents===0||!['reservation','fare','tip'].includes(r.purpose))throw Error('Invalid verified receipt');
  const ref=JSON.stringify([r.method,r.reference]);if(seen.has(ref))throw Error('Duplicate receipt');seen.add(ref);
  if(r.purpose==='tip')tips=add(tips,r.amountCents);
  else {paid=add(paid,r.amountCents);if(r.purpose==='reservation')reserved=add(reserved,r.amountCents)}
 }
 return {fareCents,reservationRequiredCents,reservationPaidCents:reserved,reservationOutstandingCents:Math.max(0,reservationRequiredCents-reserved),farePaidCents:paid,balanceCents:Math.max(0,fareCents-paid),overpaymentCents:Math.max(0,paid-fareCents),tipCents:tips,totalCollectedCents:add(paid,tips)};
}
// Validate new receipts before persistence; existing overpayments remain visible
// for reconciliation rather than disappearing when a final fare changes.
export function previewVerifiedReceipt(terms,receipt){
 const before=summarizeVerifiedPayments(terms);
 const after=summarizeVerifiedPayments({...terms,receipts:[...(terms.receipts??[]),receipt]});
 if(receipt.purpose!=='tip'&&receipt.amountCents>before.balanceCents)throw Error('Receipt exceeds outstanding fare');
 if(receipt.purpose==='reservation'&&receipt.amountCents>before.reservationOutstandingCents)throw Error('Receipt exceeds reservation requirement');
 return after;
}
