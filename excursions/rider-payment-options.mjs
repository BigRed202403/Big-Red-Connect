// Rider-initiated contact only. Never send an SMS or initiate a transfer here.
// The driver must reconcile an existing Square attempt before alternate tender.
export const ALTERNATE_PAYMENT_DESTINATIONS=Object.freeze({cash_app:'https://cash.app/$BigRedTransport1',venmo:'https://venmo.com/u/BigRedConnect'});
export function appendAlternatePaymentChoices(container,purpose){
 const doc=container.ownerDocument,d=doc.createElement('details'),summary=doc.createElement('summary'),p=doc.createElement('p');summary.textContent='Other payment options';d.className='brc-rider-payment-alternates';p.textContent=purpose==='reservation'?'Cash App and Venmo are available for established riders with driver approval. Cash by arrangement. Wait for confirmation before sending money; do not pay twice.':'Cash, Cash App and Venmo are available through your driver. Confirm the outstanding amount and that any Square checkout is closed before sending money.';
 const style=doc.createElement('style');style.textContent='.brc-rider-payment-alternates{border:1px solid #555;border-radius:9px;padding:12px;margin:10px 0;text-align:left}.brc-rider-payment-alternates summary{cursor:pointer;font-weight:650}.brc-rider-payment-alternates p{margin:10px 0;line-height:1.5}.brc-rider-payment-alternates .brc-rider-alternate-link{box-sizing:border-box;display:block;width:100%;min-height:44px;padding:10px 12px;margin-top:8px;border:1px solid #666;border-radius:9px;background:#202020;color:#fff;text-align:center;text-decoration:none;font-weight:650}';d.append(summary,style,p);
 for(const method of ['Cash App','Venmo','Cash']){const link=doc.createElement('a');link.className='brc-rider-alternate-link';link.textContent='Arrange '+method;link.href='sms:+14053784024?&body='+encodeURIComponent('Hi Big Red, I would like to arrange '+method+' for my '+(purpose==='reservation'?'reservation payment':'ride fare')+'. Please confirm before I pay.');d.append(link)}
 container.append(d);return d;
}
// Only verify a checkout the rider explicitly opened, once after leaving and returning.
export function verifyOnCheckoutReturn(doc,verify){
 let armed=false,left=false,disposed=false;
 const leave=()=>{if(armed)left=true};
 const back=()=>{if(armed&&left&&!disposed&&doc.visibilityState!=='hidden'){armed=false;left=false;void verify()}};
 const visibility=()=>doc.visibilityState==='hidden'?leave():back();
 doc.addEventListener?.('visibilitychange',visibility);doc.defaultView?.addEventListener?.('blur',leave);doc.defaultView?.addEventListener?.('focus',back);
 return {arm(){armed=true;left=false},disarm(){armed=false;left=false},dispose(){disposed=true;armed=false;doc.removeEventListener?.('visibilitychange',visibility);doc.defaultView?.removeEventListener?.('blur',leave);doc.defaultView?.removeEventListener?.('focus',back)}};
}
