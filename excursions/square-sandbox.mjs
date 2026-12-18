// Server-only sandbox adapter. No live Square endpoint or browser secrets.
const base='https://connect.squareupsandbox.com/v2';
const nonempty=x=>typeof x==='string'&&x.trim().length>0;
export function createSquareSandbox({accessToken,locationId,apiVersion,fetcher=fetch}={}){
 if(![accessToken,locationId,apiVersion].every(nonempty))throw Error('Sandbox configuration required');
 async function call(path,method='GET',body){
  const res=await fetcher(base+path,{method,headers:{Authorization:'Bearer '+accessToken,'Square-Version':apiVersion,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  if(!res.ok)throw Error('Square request unsuccessful; reconcile before retry');
  return res.json();
 }
 async function readCard(cardId,customerId){
  if(!nonempty(cardId)||!nonempty(customerId))throw Error('Missing card identity');
  const {card}=await call('/cards/'+encodeURIComponent(cardId));
  if(card?.id!==cardId||card.customer_id!==customerId||card.enabled!==true)throw Error('Card not verified');
  return {id:card.id,customerId,last4:card.last_4,brand:card.card_brand};
 }
 async function readPayment(paymentId,{customerId,amountCents,bookingReference}){
  if(![paymentId,customerId,bookingReference].every(nonempty)||!Number.isSafeInteger(amountCents)||amountCents<=0)throw Error('Invalid verification request');
  const {payment:p}=await call('/payments/'+encodeURIComponent(paymentId));
  if(p?.id!==paymentId||p.status!=='COMPLETED'||p.location_id!==locationId||p.customer_id!==customerId||p.reference_id!==bookingReference||p.amount_money?.amount!==amountCents||p.amount_money?.currency!=='USD'||(p.refunded_money?.amount??0)!==0)throw Error('Payment not verified');
  return {reference:p.id,amountCents,verified:true,method:'square'};
 }
 return Object.freeze({readCard,readPayment});
}
