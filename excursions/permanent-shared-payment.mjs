import {safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
const money=c=>Number.isSafeInteger(c)?'$'+(c/100).toFixed(2):'—';
const cents=s=>/^\d+(?:\.\d{1,2})?$/.test(s??'')?Math.round(Number(s)*100):null;
// Pre-trip estimate is informational, never used as an amount to collect.
export function driverPaymentSummary(v){
 const rows=[['Received',v.receivedCents],['Reservation due now',v.reservationDueCents],['Ride balance due now',v.balanceDueCents]];
 if(Number.isSafeInteger(v.estimatedAfterReservationCents)&&v.estimatedAfterReservationCents>=0)rows.push(['Estimated remaining fare after reservation',v.estimatedAfterReservationCents]);
 return [...rows,['Tips',v.tipCents],['Refund due',v.refundDueCents]];
}
const dialogStyles=`
.brc-payment-dialog{box-sizing:border-box;width:min(calc(100vw - 24px),560px);max-width:100%;max-height:85vh;max-height:85dvh;margin:auto;overflow:auto;padding:clamp(12px,3vw,22px);background:#181818;color:#fff;border:1px solid #555;border-radius:12px}
.brc-payment-dialog::backdrop{background:rgba(0,0,0,.65)}
.brc-payment-dialog h2,.brc-payment-dialog p{margin:0;line-height:1.4;overflow-wrap:anywhere}
.brc-payment-dialog h2{margin-bottom:10px}.brc-payment-dialog .brc-payment-status{margin-bottom:12px;color:#ddd}
.brc-payment-dialog .brc-payment-content{display:grid;gap:10px;min-width:0}
.brc-payment-dialog .brc-payment-summary{display:grid;gap:6px;padding:12px;background:#101010;border-radius:8px}
.brc-payment-dialog .brc-payment-summary p{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.brc-payment-dialog .brc-payment-summary strong{text-align:right;white-space:nowrap}
.brc-payment-dialog label{display:grid;gap:6px;min-width:0}
.brc-payment-dialog input,.brc-payment-dialog select,.brc-payment-dialog button,.brc-payment-dialog a{box-sizing:border-box;width:100%;min-width:0;min-height:44px;font:inherit;white-space:normal;padding:10px 12px;border:1px solid #666;border-radius:8px;background:#202020;color:#fff}
.brc-payment-dialog a{display:block;text-align:center}.brc-payment-dialog button{cursor:pointer;font-weight:650}.brc-payment-dialog button:disabled{opacity:.5;cursor:default}
.brc-payment-dialog [hidden]{display:none!important}.brc-payment-dialog .brc-payment-close{margin-top:14px}
`;
// Existing review actions open this single owner-only payment panel, not a new page.
export async function openSharedDriverPayment(bookingId,{doc=document,fetcher=fetch,notify=globalThis.alert,onLegacyRecovery}={}){
 const call=async b=>{
  const r=await fetcher('/secure-admin/driver/shared-payment',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId,...b})});
  if(!r.ok)throw Error('Payment requires review');return r.json();
 };
 const el=(tag,t)=>{const n=doc.createElement(tag);if(t!==undefined)n.textContent=t;return n};
 const dialog=el('dialog'),content=el('div'),heading=el('h2','Review payment'),close=el('button','Close'),status=el('p');
 dialog.className='brc-payment-dialog';content.className='brc-payment-content';status.className='brc-payment-status';status.setAttribute?.('role','status');close.className='brc-payment-close';const style=el('style',dialogStyles);
 close.type='button';close.addEventListener('click',()=>dialog.close());dialog.append(style,heading,status,content,close);doc.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
 let busy=false,pending=null;
 function button(label,fn){const b=el('button',label);b.type='button';b.className='btn';b.addEventListener('click',fn);return b}
 function field(label,node){const l=el('label',label);l.append(node);return l}
 function transferField(method,reference){const l=field('Transfer reference',reference);const sync=()=>{l.hidden=method.value==='cash';reference.disabled=l.hidden};method.addEventListener('change',sync);sync();return l}
 function draw(data){
  const v=data?.payment,a=data?.checkout;if(v?.bookingId!==bookingId||!Number.isSafeInteger(v.revision))throw Error();
  if(data.legacyRecoveryRequired&&typeof onLegacyRecovery==='function'){dialog.close();Promise.resolve(onLegacyRecovery()).catch(()=>notify?.('Existing payment requires review.'));return}
  content.replaceChildren();
  const summary=el('div');summary.className='brc-payment-summary';
  for(const [label,n] of driverPaymentSummary(v)){const row=el('p');row.append(el('span',label),el('strong',money(n)));summary.append(row)}content.append(summary);
  status.textContent=v.reviewRequired?'Payment requires review. Do not collect twice.':v.holdExpired?'Reservation hold expired — no deposit due now.':'Payment status: '+v.status.replaceAll('_',' ');
  const execute=async cmd=>{
   if(busy)return;busy=true;pending=cmd;for(const b of content.querySelectorAll('button'))b.disabled=true;close.disabled=true;
   status.textContent=cmd.action==='square_inspect'?'Verifying Square payment…':'Updating payment…';
   try{const result=await call(cmd);pending=null;draw(result);if(cmd.action==='square_inspect'){const message={receipt_verified:'Square receipt verified and recorded. Review the updated balance.',closed_no_tender:'Square reports this checkout cancelled with no tender. Close or reconcile the checkout before collecting again.',unpaid_or_pending:'No completed Square payment verified yet. If the rider paid, wait and verify again.',review_required:'Square payment needs reconciliation. Do not collect again.'}[result.verificationResult]??'Verification completed; no confirmed result returned. Review payment before collecting again.';status.textContent=message}}
   catch{status.textContent='Action unconfirmed. Retry the same command or close and review payment history.';content.replaceChildren(button('Retry same command',()=>execute(pending)),button('Read payment status',refresh))}
   finally{busy=false;close.disabled=false}
  };
  const rev={expectedRevision:v.revision};
  const cmd=()=>({...rev,commandId:crypto.randomUUID()});
  if(a){
   if(a.state==='created'&&safeHostedCheckoutLink(a.url,'production')){const link=el('a','Open existing Square checkout');link.href=a.url;link.target='_blank';link.rel='noopener noreferrer';content.append(link)}
   if(['created','closing'].includes(a.state))content.append(button('Verify Square payment',()=>execute({action:'square_inspect',attemptId:a.attemptId})));
   if(a.state==='submitted')content.append(button('Recover existing checkout',()=>execute({action:'square_recover',attemptId:a.attemptId})));
   if(['prepared','created','closing'].includes(a.state))content.append(button('Close unused checkout',()=>{if(globalThis.confirm('Close this checkout only if the rider no longer needs it?'))execute({action:'square_close',attemptId:a.attemptId})}));
  }
  const alternate=v.alternatePayment;
  if(alternate){const label={cash:'Cash',venmo:'Venmo',cash_app:'Cash App'}[alternate.method]??'Alternate payment';content.append(el('p',label+' '+money(alternate.amountCents)+' · '+(alternate.state==='approved'?'Approved — awaiting receipt':'Requires reconciliation')),button('Reconcile — no payment received',()=>{if(globalThis.confirm('Confirm you checked the transfer account, no additional unrecorded payment was received, and the rider has been told not to transfer before reopening card collection.'))execute({action:'alternate_no_transfer',...cmd(),confirmedNoTransfer:true})}));}
  if(!a&&!v.reviewRequired){
   if(!alternate&&v.rideKind==='standard'&&v.rideStatus==='confirmed'&&v.receivedCents===0){
    const reservation=el('input');reservation.type='number';reservation.min='0';reservation.step='.01';
    content.append(field('Reservation amount ($)',reservation),button('Set reservation amount',()=>{const n=cents(reservation.value);if(n!==null&&globalThis.confirm('Set reservation to '+money(n)+'?'))execute({action:'reservation_terms',...cmd(),reservationRequiredCents:n})}));
   }
   if(!alternate&&['completed','awaiting_balance'].includes(v.rideStatus)){
    const tip=el('input');tip.type='number';tip.min='.01';tip.step='.01';
    const method=el('select');for(const [key,label] of [['cash','Cash'],['venmo','Venmo'],['cash_app','Cash App']]){const o=el('option',label);o.value=key;method.append(o)}
    const reference=el('input');reference.placeholder='Transfer reference (digital tips)';
    content.append(field('Tip received ($)',tip),field('Tip received via',method),transferField(method,reference),button('Record received tip',()=>{const amountCents=cents(tip.value),ref=method.value==='cash'?'cash-'+crypto.randomUUID():reference.value.trim();if(amountCents>0&&ref&&globalThis.confirm('Confirm this tip was actually received?'))execute({action:'manual',...cmd(),purpose:'tip',method:method.value,reference:ref,amountCents,confirmedReceived:true,alternateApproved:false,establishedCustomer:false,goodPaymentStanding:false})}));
   }
   const due=v.reservationDueCents||v.balanceDueCents,purpose=v.reservationDueCents?'reservation':'balance';
   if(due>0){
    const value=el('input');value.type='number';value.min='.01';value.max=String(due/100);value.step='.01';value.value=(due/100).toFixed(2);
    content.append(field('Amount to collect ($)',value));if(!alternate)content.append(button('Create Square checkout',()=>{const n=cents(value.value);if(n>0&&n<=due)execute({action:'square_begin',...rev,attemptId:crypto.randomUUID(),purpose,amountCents:n})}));
    const method=el('select');for(const [key,label] of [['cash','Cash'],['venmo','Venmo'],['cash_app','Cash App']]){const o=el('option',label);o.value=key;method.append(o)}
    if(alternate){value.value=(alternate.amountCents/100).toFixed(2);value.max=String(alternate.amountCents/100);method.value=alternate.method;method.disabled=true;}
    else if(v.alternateApprovalAvailable===true)content.append(field('Alternate payment method / received via',method),button('Approve alternate payment',()=>{const n=cents(value.value);if(n!==due){notify?.('Approve the full current amount due.');return}const reviewed=purpose==='reservation'&&v.rideKind==='excursion'&&method.value!=='cash';if(!globalThis.confirm((reviewed?'Confirm this is an established rider in good payment standing. ':'')+'Approve '+money(n)+' via '+method.options[method.selectedIndex].text+'? Card collection stays blocked until receipt or reconciliation.'))return;execute({action:'alternate_approve',...cmd(),purpose,method:method.value,amountCents:n,establishedCustomer:reviewed,goodPaymentStanding:reviewed})}));
    const reference=el('input');reference.placeholder='Transfer reference (digital payments)';
    if(alternate||v.alternateApprovalAvailable!==true)content.append(field(alternate?'Approved method':'Money already received via',method));content.append(transferField(method,reference),button('Record received payment',()=>{
     const n=cents(value.value),ref=method.value==='cash'?'cash-'+crypto.randomUUID():reference.value.trim();
     if(alternate&&(alternate.purpose!==purpose||n>alternate.amountCents||method.value!==alternate.method))return;
     if(!(n>0&&n<=due&&ref)||!globalThis.confirm('Confirm '+money(n)+' has already been received, not merely promised?'))return;
     const reservationAlternate=purpose==='reservation'&&method.value!=='cash';
     if(reservationAlternate&&!globalThis.confirm('Confirm established customer, good payment standing and approved alternate tender?'))return;
     execute({action:'manual',...cmd(),purpose,method:method.value,reference:ref,amountCents:n,confirmedReceived:true,alternateApproved:reservationAlternate,establishedCustomer:reservationAlternate,goodPaymentStanding:reservationAlternate});
    }));
   }
  }
  if(data.refundAttempt){
   const r=data.refundAttempt;content.append(el('p','Square refund '+money(r.amountCents)+' · '+r.state.toLowerCase()));
   if(!['FAILED','REJECTED'].includes(r.state))content.append(button('Resume or verify existing refund',()=>execute({action:'square_refund_submit',...cmd(),paymentReference:r.paymentReference,confirmed:true})));
  }else if(data.lateReceipt){
   const r=data.lateReceipt;content.append(el('p','Late card payment requires return.'),button('Refund late payment',()=>{if(globalThis.confirm('Refund the remaining amount of this late card payment?'))execute({action:'square_refund_submit',...cmd(),paymentReference:r.paymentReference,confirmed:true})}));
  }
  if(!data.refundAttempt&&v.refundDueCents>0&&Array.isArray(v.receipts)){

   const receipts=v.receipts.filter(r=>r.purpose==='reservation'&&r.amountCents>r.refundedCents);
   for(const r of receipts){
    if(r.method==='square')content.append(button('Refund remaining eligible amount to original card',()=>{if(globalThis.confirm('Return '+money(Math.min(v.refundDueCents,r.amountCents-r.refundedCents))+' to the original card?'))execute({action:'square_refund_submit',...cmd(),paymentReference:r.reference,confirmed:true})}));
    const amount=el('input');amount.type='number';amount.step='.01';amount.value=(Math.min(v.refundDueCents,r.amountCents-r.refundedCents)/100).toFixed(2);
    const reference=el('input');reference.placeholder=r.method==='square'?'Completed Square refund ID':'Returned payment reference';
    content.append(el('p','Refund original '+r.method+' receipt'),field('Refund amount ($)',amount),reference,button(r.method==='square'?'Verify completed Square refund':'Record returned payment',()=>{
     const n=cents(amount.value),ref=reference.value.trim();if(!(n>0&&n<=v.refundDueCents&&n<=r.amountCents-r.refundedCents&&ref))return;
     if(r.method!=='square'&&!globalThis.confirm('Confirm this amount was actually returned to the customer?'))return;
     execute({action:r.method==='square'?'square_refund_verify':'manual_refund',...cmd(),paymentReference:r.reference,reference:ref,amountCents:n,...(r.method==='square'?{}:{confirmedReturned:true})});
    }));
   }
  }
 }
 async function refresh(){if(busy)return;busy=true;try{draw(await call({action:'read'}))}catch{status.textContent='Payment status unavailable.';content.replaceChildren(button('Refresh',refresh));notify?.('Payment review unavailable. No payment initiated.')}finally{busy=false}}
 await refresh();
}
