// Isolated browser component. Host must load https://sandbox.web.squarecdn.com/v1/square.js
// and supply authenticated submission to a sandbox-only server endpoint.
// No access tokens, PAN, CVV or payment tokens are persisted by this component.
import {CONSENT_VERSION,CONSENT_TEXT} from './payment-consent.mjs';
export async function mountSquareCard({Square,applicationId,locationId,container,submit,bookingId,billingContact}){
 if(!applicationId?.startsWith('sandbox-')||!locationId||!bookingId||typeof submit!=='function'||!Square?.payments)throw Error('Sandbox payment configuration required');
 const doc=container.ownerDocument;
 const section=doc.createElement('section');
 const heading=doc.createElement('h3');heading.textContent='Secure reservation payment • Sandbox';
 const host=doc.createElement('div');
 const label=doc.createElement('label'),check=doc.createElement('input');check.type='checkbox';
 label.append(check,doc.createTextNode(CONSENT_TEXT));
 const button=doc.createElement('button');button.type='button';button.textContent='Authorize $60 reservation';button.disabled=true;
 const status=doc.createElement('p');status.setAttribute('role','status');
 section.append(heading,host,label,button,status);container.replaceChildren(section);
 const payments=Square.payments(applicationId,locationId),card=await payments.card();
 await card.attach(host);
 let busy=false,locked=false;
 check.addEventListener('change',()=>{button.disabled=busy||locked||!check.checked});
 button.addEventListener('click',async()=>{
  if(busy||locked||!check.checked)return;
  busy=true;button.disabled=true;check.disabled=true;
  let submitted=false;
  try{
   const token=await card.tokenize({amount:'60.00',currencyCode:'USD',intent:'CHARGE_AND_STORE',customerInitiated:true,sellerKeyedIn:false,billingContact});
   if(token.status!=='OK'||!token.token){status.textContent='Card verification unsuccessful. Please try again.';return}
   submitted=true;locked=true;
   const result=await submit({bookingId,sourceToken:token.token,consentVersion:CONSENT_VERSION,explicitConsent:true});
   status.textContent=result?.confirmed===true?'Reservation confirmed.':'Payment submitted. Check your reservation status before trying again.';
  }catch{status.textContent=submitted?'Payment outcome uncertain. Check your reservation status.':'Card verification unavailable. Please try again.'}
  finally{busy=false;check.disabled=locked;button.disabled=locked||!check.checked}
 });
 return {destroy:async()=>{locked=true;button.disabled=true;await card.destroy();section.remove()}};
}
