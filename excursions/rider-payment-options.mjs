// Rider-initiated contact only. Never send an SMS or initiate a transfer here.
// The driver must reconcile an existing Square attempt before alternate tender.
// The authenticated server projection supplies the approved destination.
export function safeAlternateUrl(method,value){
 try{const u=new URL(value);return !u.username&&!u.password&&!u.search&&!u.hash&&((method==='cash_app'&&u.origin==='https://cash.app'&&/^\/\$[A-Za-z0-9_]+$/.test(u.pathname))||(method==='venmo'&&u.origin==='https://venmo.com'&&/^\/u\/[A-Za-z0-9_-]+$/.test(u.pathname)))?u.href:null}catch{return null}
}
export function appendApprovedAlternatePayment(container,approval,{now=Date.now,readLatest}={}){
 if(!approval)return false;
 const doc=container.ownerDocument,p=doc.createElement('p'),label={cash:'Cash',venmo:'Venmo',cash_app:'Cash App'}[approval.method];
 p.setAttribute('role','status');
 const active=()=>approval.state==='approved'&&Number.isSafeInteger(approval.expiresMs)&&now()<approval.expiresMs&&Number.isSafeInteger(approval.amountCents)&&approval.amountCents>0&&!!label;
 const review=()=>{p.textContent='Alternate payment requires driver review. Do not pay again until confirmed.'};
 container.append(p);
 if(!active()){review();return true}
 const amount='$'+(approval.amountCents/100).toFixed(2);
 p.textContent=label+' approved for '+amount+'. Payment is not yet confirmed.';
 if(approval.method==='cash'){p.textContent+=' Pay your driver as arranged.';return true}
 const url=safeAlternateUrl(approval.method,approval.url);
 if(!url){review();return true}
 const button=doc.createElement('button');button.type='button';button.className='btn brc-rider-pay';button.textContent='Open '+label;
 button.addEventListener('click',async()=>{
  if(button.disabled)return;button.disabled=true;
  try{
   if(!active()||typeof readLatest!=='function')throw Error();
   const latest=await readLatest();
   const next=safeAlternateUrl(latest?.method,latest?.url);
   if(!latest||latest.state!=='approved'||latest.revision!==approval.revision||latest.purpose!==approval.purpose||latest.method!==approval.method||latest.amountCents!==approval.amountCents||latest.expiresMs!==approval.expiresMs||!active()||next!==url)throw Error();
   doc.defaultView.location.assign(next);
  }catch{button.remove();review()}
 });
 container.append(button);return true;
}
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
