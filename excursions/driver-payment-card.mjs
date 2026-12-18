// Operational display only. Server must reauthorize every action and verify receipts.
const money=n=>Number.isSafeInteger(n)&&n>=0?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100):'—';
const labels={paid:'Paid',balance_due:'Balance due',reservation_due:'Reservation due',refund_pending:'Refund pending',refunded:'Refunded',deposit_received:'Reservation received',retained_payment:'Payment retained',not_due:'Not due',untracked:'Not tracked',review_required:'Payment needs review'};
export function driverPaymentModel(view){
 if(!view||typeof view.bookingId!=='string'||!Number.isSafeInteger(view.revision))throw Error('Invalid payment view');
 const known=Object.hasOwn(labels,view.status);
 const review=!known||view.reviewRequired!==false||view.status==='review_required';
 const due=view.recordedOutstandingCents;
 const eligible=!review&&view.status==='balance_due'&&Number.isSafeInteger(due)&&due>0&&((view.rideKind==='standard'&&view.rideStatus==='completed')||(view.rideKind==='excursion'&&view.rideStatus==='awaiting_balance'));
 const action=eligible?(view.paymentMethod==='square'?'verify_square':['cash','cash_app','venmo'].includes(view.paymentMethod)?'record_received':null):null;
 return {id:view.bookingId,revision:view.revision,status:review?'Payment needs review':labels[view.status],review,received:money(view.recordedReceiptsCents),balance:money(due),reservationDue:money(view.reservationDueCents),refundDue:money(view.refundDueCents),action};
}
export function renderDriverPayment(container,view,{onAction,enabledActions=[]}={}){
 const m=driverPaymentModel(view),doc=container.ownerDocument;
 const section=doc.createElement('section'),heading=doc.createElement('h3');heading.textContent=m.status;section.append(heading);
 const dl=doc.createElement('dl');
 for(const [label,value] of [['Received',m.received],['Outstanding balance',m.balance],['Reservation due',m.reservationDue],['Refund due',m.refundDue]]){const dt=doc.createElement('dt'),dd=doc.createElement('dd');dt.textContent=label;dd.textContent=value;dl.append(dt,dd)}
 section.append(dl);
 if(m.review){const p=doc.createElement('p');p.textContent='Do not collect again. Review in Admin Mode.';section.append(p)}
 if(m.action){const b=doc.createElement('button');b.type='button';b.textContent=m.action==='verify_square'?'Verify Square payment':'Record payment received';b.disabled=typeof onAction!=='function'||!enabledActions.includes(m.action);b.addEventListener('click',()=>{if(!b.disabled)onAction({id:m.id,expectedRevision:m.revision,action:m.action})});section.append(b)}
 container.replaceChildren(section);return m;
}
