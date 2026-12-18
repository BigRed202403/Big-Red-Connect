const money=n=>Number.isSafeInteger(n)&&n>=0?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100):null;
const labels={paid:'Paid',balance_due:'Balance due',reservation_due:'Reservation payment due',refund_pending:'Refund pending',refunded:'Refund completed',deposit_received:'Reservation payment received',retained_payment:'Reservation payment retained',not_due:'No payment due',untracked:'Payment details unavailable',review_required:'Payment being reviewed'};
const methods={square:'Card',cash:'Cash',cash_app:'Cash App',venmo:'Venmo'};
export function riderReceiptModel(v){
 if(!v||typeof v.bookingId!=='string'||!Number.isSafeInteger(v.revision))throw Error('Invalid payment view');
 const review=!Object.hasOwn(labels,v.status)||['review_required','untracked'].includes(v.status);
 const rows=[];
 if(!review){
  for(const [label,key] of [['Final fare','finalFareCents'],['Payment received','receivedCents'],['Reservation payment due','reservationDueCents'],['Remaining balance','balanceDueCents'],['Refund pending','refundDueCents'],['Refund received','refundedCents']]){
   const value=money(v[key]);if(value!==null&&(key==='finalFareCents'||key==='receivedCents'||v[key]>0))rows.push({label,value});
  }
 }
 const receipt=!review&&v.status==='paid'&&v.receiptAvailable===true&&money(v.finalFareCents)!==null&&v.finalFareCents===v.receivedCents&&v.refundedCents===0;
 return {status:Object.hasOwn(labels,v.status)?labels[v.status]:'Payment details unavailable',rows,receipt,method:!review&&Object.hasOwn(methods,v.paymentMethod)?methods[v.paymentMethod]:null,message:v.status==='review_required'?'Please do not submit another payment while we review your payment.':null};
}
export function mountRiderReceipt(container,{id,loadPayment}){
 if(typeof loadPayment!=='function'||typeof id!=='string'||!id.trim())throw Error('Authenticated booking loader required');
 const doc=container.ownerDocument;let generation=0,disposed=false;
 const node=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n};
 function show(message){const p=node('p',message);p.setAttribute('role','status');container.replaceChildren(p)}
 async function refresh(){
  if(disposed)return;
  const g=++generation;show('Loading payment details…');
  try{
   const v=await loadPayment(id);if(disposed||g!==generation)return;
   if(v.bookingId!==id)throw Error('Booking mismatch');
   const m=riderReceiptModel(v),section=node('section');section.append(node('h3',m.receipt?'Ride receipt':'Payment status'),node('p',m.status));
   const dl=node('dl');if(m.method)dl.append(node('dt','Payment method'),node('dd',m.method));
   for(const r of m.rows)dl.append(node('dt',r.label),node('dd',r.value));section.append(dl);
   if(m.message)section.append(node('p',m.message));
   container.replaceChildren(section);
  }catch{if(!disposed&&g===generation)show('Payment details unavailable. Please contact Big Red Connect if you need assistance.')}
 }
 const ready=refresh();return {ready,refresh,dispose(){disposed=true;generation++;container.replaceChildren()}};
}
