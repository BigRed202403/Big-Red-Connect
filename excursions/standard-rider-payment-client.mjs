// Authenticated same-origin receipt and checkout operations. No card details.
import {safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
import {appendAlternatePaymentChoices,appendApprovedAlternatePayment} from './rider-payment-options.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
export function createStandardRiderPaymentClient({fetcher=fetch}={}){
 async function request(path,options={}){
  const res=await fetcher(path,{credentials:'same-origin',redirect:'error',cache:'no-store',...options});
  if(!res.ok)throw Error('Payment unavailable');return res.json();
 }
 return {
  async receipt(bookingId){if(!id(bookingId))throw Error('Invalid booking');const v=await request('/secure-rider/payment?id='+encodeURIComponent(bookingId));if(v?.bookingId!==bookingId||v.rideKind!=='standard'||typeof v.receiptAvailable!=='boolean')throw Error('Receipt unavailable');return v},
  async checkout(bookingId,action){if(!id(bookingId)||!['open','verify'].includes(action))throw Error('Invalid checkout');const v=await request('/secure-rider/standard-payment/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId,action})});if(v?.status==='created'&&safeHostedCheckoutLink(v.url,'production'))return v;if(['paid_in_full','pending_review','review_required'].includes(v?.status))return {status:v.status};throw Error('Payment requires review')}
 };
}
const money=c=>Number.isSafeInteger(c)&&c>=0?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100):null;
export async function showStandardRiderPayment(container,bookingId,{client=createStandardRiderPaymentClient()}={}){
 const doc=container.ownerDocument,status=doc.createElement('p');status.setAttribute('role','status');status.textContent='Checking payment…';container.replaceChildren(status);
 try{
  const v=await client.receipt(bookingId);
  if(v.alternatePayment){status.textContent='Alternate payment arrangement';appendApprovedAlternatePayment(container,v.alternatePayment,{readLatest:async()=>(await client.receipt(bookingId)).alternatePayment});return}
  if(v.refundDueCents>0){status.textContent='Refund pending · '+money(v.refundDueCents);return}
  if(v.status==='refunded'){status.textContent='Refunded · '+money(v.refundedCents);return}
  if(v.status==='not_due'&&!v.sharedCheckoutAvailable){status.textContent='No payment due right now.';return}
  if(v.receiptAvailable&&v.status==='paid'){status.textContent='Paid in full · '+money(v.receivedCents)+' · '+(v.paymentMethod==='square'?'Card':v.paymentMethod==='cash_app'?'Cash App':v.paymentMethod==='venmo'?'Venmo':v.paymentMethod==='mixed'?'Mixed methods':'Cash')+(v.tipCents>0?' · Tip '+money(v.tipCents):'');return}
  if(v.paymentMethod!=='square'&&!v.sharedCheckoutAvailable){status.textContent=v.status==='balance_due'?'Amount due: '+money(v.balanceDueCents)+' · Pay your driver.':v.status==='reservation_due'?'Reservation remaining: '+money(v.reservationDueCents)+' · Contact your driver.':v.status==='deposit_received'?'Reservation received · '+money(v.reservationPaidCents??v.receivedCents):'Payment status requires driver review.';if(['balance_due','reservation_due'].includes(v.status))appendAlternatePaymentChoices(container,v.status==='reservation_due'?'reservation':'balance');return}
  if(!['balance_due','reservation_due','review_required'].includes(v.status)){status.textContent='Payment not available yet.';return}
  status.textContent=v.status==='balance_due'?'Amount due: '+money(v.balanceDueCents):v.status==='reservation_due'?'Reservation remaining: '+money(v.reservationDueCents):'Check or resume your existing card payment.';
  const pay=doc.createElement('button'),verify=doc.createElement('button');pay.type=verify.type='button';pay.className=verify.className='btn btn-secondary';pay.textContent='Open secure Square checkout';verify.textContent='Verify payment';
  let busy=false;
  async function act(action){
   if(busy)return;busy=true;pay.disabled=verify.disabled=true;
   try{
    const r=await client.checkout(bookingId,action);
    if(r.status==='paid_in_full'){await showStandardRiderPayment(container,bookingId,{client});return}
    if(r.status==='created'){
     const link=doc.createElement('a');link.href=r.url;link.className='btn';link.target='_blank';link.rel='noopener noreferrer';link.textContent='Continue to Square';container.replaceChildren(status,link,verify);if(['balance_due','reservation_due'].includes(v.status))appendAlternatePaymentChoices(container,v.status==='reservation_due'?'reservation':'balance');status.textContent='Complete card payment in Square, then return here and verify. Do not pay twice.';
    }else status.textContent=r.status==='pending_review'?'Payment not confirmed yet. Verify again shortly.':'Payment requires driver review. Do not submit a second payment.';
   }catch{status.textContent='Payment could not be confirmed. Check with your driver before trying again.'}finally{busy=false;pay.disabled=verify.disabled=false}
  }
  pay.addEventListener('click',()=>act('open'));verify.addEventListener('click',()=>act('verify'));container.append(pay,verify);if(['balance_due','reservation_due'].includes(v.status))appendAlternatePaymentChoices(container,v.status==='reservation_due'?'reservation':'balance');
 }catch{status.textContent='Payment status unavailable. Please try again or text RED.'}
}

