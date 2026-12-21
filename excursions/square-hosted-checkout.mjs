import {sharedLedgerEnabled} from './shared-payment-production-gate.mjs';
// Square-hosted checkout. Sandbox is the default; production requires a separate explicit gate. Trusted booking intent is supplied by the server.
// This module cannot save cards or initiate an automatic card-on-file charge.
const BASES=Object.freeze({sandbox:'https://connect.squareupsandbox.com/v2',production:'https://connect.squareup.com/v2'});
const valid=(x,max=200)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
const money=(m,amount)=>m?.amount===amount&&m.currency==='USD';
const none=m=>m===undefined||money(m,0);
export const safeHostedCheckoutLink=(url,environment='sandbox')=>{
 try{const u=new URL(url);return u.origin===(environment==='production'?'https://square.link':environment==='sandbox'?'https://sandbox.square.link':'')&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/u\/[a-zA-Z0-9_-]+$/.test(u.pathname)&&url.length<=255}catch{return false}
};
export function validateHostedCheckout(intent,purpose='reservation',shared=false){
 if(!['reservation','balance'].includes(purpose)||!valid(intent?.bookingId)||!valid(intent.bookingReference,40)||!valid(intent.idempotencyKey,192)||intent.purpose!==purpose||!Number.isSafeInteger(intent.amountCents)||intent.amountCents<=0||(purpose==='reservation'&&!shared&&intent.amountCents!==6000)||intent.authorized!==true)throw Error('Invalid authorized checkout');
}
export const validateReservationCheckout=intent=>validateHostedCheckout(intent,'reservation');
export function createSquareHostedCheckout({accessToken,locationId,apiVersion,fetcher=fetch,purpose='reservation',environment='sandbox',liveEnabled=false,rideKind='excursion',shared=false,sharedLiveEnabled=false}={}){
 if((shared&&environment!=='sandbox'&&sharedLiveEnabled!==true)||!['standard','excursion'].includes(rideKind)||(rideKind==='standard'&&purpose!=='balance'&&!shared)||!Object.hasOwn(BASES,environment)||(environment==='production'&&liveEnabled!==true)||!['reservation','balance'].includes(purpose)||![accessToken,locationId,apiVersion].every(x=>valid(x,500)))throw Error('Checkout configuration unavailable');
 const BASE=BASES[environment],safeLink=url=>safeHostedCheckoutLink(url,environment);
 async function call(path,method='GET',body){
  try{
   const r=await fetcher(BASE+path,{method,redirect:'error',headers:{Authorization:'Bearer '+accessToken,'Square-Version':apiVersion,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   if(!r.ok)throw Error();
   const data=await r.json();if(data?.errors?.length)throw Error();return data;
  }catch{throw Error('Square checkout unavailable; reconcile before retry')}
 }
 async function createLink(intent){
  validateHostedCheckout(intent,purpose,shared);
  const data=await call('/online-checkout/payment-links','POST',{
   idempotency_key:intent.idempotencyKey,
   order:{location_id:locationId,reference_id:intent.bookingReference,line_items:[{name:rideKind==='standard'?'Big Red Connect ride fare':'Big Red Connect excursion '+purpose,quantity:'1',base_price_money:{amount:intent.amountCents,currency:'USD'}}]},
   checkout_options:{allow_tipping:false,ask_for_shipping_address:false}
  });
  const link=data?.payment_link;
  if(!valid(link?.id)||!valid(link.order_id,192)||!safeLink(link.url))throw Error('Checkout outcome unknown; reconcile before retry');
  const order=(await call('/orders/'+encodeURIComponent(link.order_id))).order;
  if(order?.id!==link.order_id||order.location_id!==locationId||order.reference_id!==intent.bookingReference||!money(order.total_money,intent.amountCents)||!['DRAFT','OPEN'].includes(order.state))throw Error('Checkout order not verified');
  return {linkId:link.id,orderId:link.order_id,url:link.url,locationId};
 }
 async function readPayment(paymentId,intent,checkout){
  validateHostedCheckout(intent,purpose,shared);
  if(!valid(paymentId)||!valid(checkout?.orderId,192)||!valid(checkout.linkId)||checkout.locationId!==locationId||!safeLink(checkout.url))throw Error('Invalid checkout identity');
  const p=(await call('/payments/'+encodeURIComponent(paymentId))).payment;
  if(p?.id!==paymentId||p.order_id!==checkout.orderId||p.location_id!==locationId||p.status!=='COMPLETED'||!money(p.amount_money,intent.amountCents)||!money(p.total_money,intent.amountCents)||!none(p.tip_money)||!none(p.refunded_money))throw Error('Checkout payment not verified');
  const o=(await call('/orders/'+encodeURIComponent(checkout.orderId))).order;
  if(o?.id!==checkout.orderId||o.location_id!==locationId||o.reference_id!==intent.bookingReference||!money(o.total_money,intent.amountCents)||!['OPEN','COMPLETED'].includes(o.state))throw Error('Checkout order not verified');
  return {reference:p.id,orderId:o.id,linkId:checkout.linkId,locationId,amountCents:intent.amountCents,method:'square',verified:true};
 }
 // Bounded read-only recovery after the creation response was lost.
 // Never treats a missing or truncated result as authority to create again.
 async function recoverLink(intent){
  validateHostedCheckout(intent,purpose,shared);
  const matches=[],seen=new Set();let cursor='',checked=0;
  for(let page=0;page<3;page++){
   const params=new URLSearchParams({limit:'10'});if(cursor)params.set('cursor',cursor);
   const data=await call('/online-checkout/payment-links?'+params);
   const list=data.payment_links??[];
   if(!Array.isArray(list)||checked+list.length>25)throw Error('Checkout recovery incomplete; review required');
   for(const link of list){
    checked++;
    if(!valid(link?.id)||!valid(link.order_id,192)||seen.has(link.id))throw Error('Checkout recovery ambiguous');
    seen.add(link.id);
    const order=(await call('/orders/'+encodeURIComponent(link.order_id))).order;
    if(order?.id!==link.order_id)throw Error('Checkout recovery incomplete');
    if(order.reference_id!==intent.bookingReference)continue;
    if(order.location_id!==locationId||!money(order.total_money,intent.amountCents)||!['DRAFT','OPEN','COMPLETED'].includes(order.state)||!safeLink(link.url))throw Error('Checkout recovery mismatch');
    matches.push({linkId:link.id,orderId:link.order_id,url:link.url,locationId});
   }
   if(data.cursor===undefined||data.cursor===''){
    if(matches.length!==1)throw Error('Checkout recovery requires unique match');
    return matches[0];
   }
   if(!valid(data.cursor,2000)||data.cursor===cursor)throw Error('Checkout recovery incomplete');
   cursor=data.cursor;
  }
  throw Error('Checkout recovery incomplete; review required');
 }
 async function inspect(intent,checkout){
  validateHostedCheckout(intent,purpose,shared);
  if(!valid(checkout?.orderId,192)||!valid(checkout.linkId)||checkout.locationId!==locationId||!safeLink(checkout.url))throw Error('Invalid checkout identity');
  const o=(await call('/orders/'+encodeURIComponent(checkout.orderId))).order;
  if(o?.id!==checkout.orderId||o.location_id!==locationId||o.reference_id!==intent.bookingReference||!money(o.total_money,intent.amountCents)||!['DRAFT','OPEN','COMPLETED','CANCELED'].includes(o.state))throw Error('Checkout order not verified');
  const tenders=o.tenders??[];
  if(!Array.isArray(tenders)||tenders.length>1)throw Error('Multiple or invalid tenders require review');
  if(tenders.length===1){
   const tender=tenders[0];
   if(!valid(tender.payment_id,192)||!money(tender.amount_money,intent.amountCents))throw Error('Tender requires review');
   return {status:'paid',payment:await readPayment(tender.payment_id,intent,checkout)};
  }
  if(o.state==='COMPLETED')throw Error('Completed order without verified payment');
  return {status:o.state==='CANCELED'?'cancelled_no_tender':'unpaid_or_pending'};
 }
 // DELETE may race with a payment. Never infer absence of payment solely
 // from the deletion response, and never release the local payment claim.
 async function closeLink(intent,checkout){
  const before=await inspect(intent,checkout);
  if(before.status!=='unpaid_or_pending')return before;
  const d=await call('/online-checkout/payment-links/'+encodeURIComponent(checkout.linkId),'DELETE');
  if(d.id!==checkout.linkId||(d.cancelled_order_id!==undefined&&d.cancelled_order_id!==checkout.orderId))throw Error('Checkout closure outcome unknown');
  return inspect(intent,checkout);
 }
 return Object.freeze(purpose==='balance'?{createBalanceLink:createLink,readBalancePayment:readPayment,recoverBalanceLink:recoverLink,inspectBalance:inspect,closeBalanceLink:closeLink}:{createReservationLink:createLink,readReservationPayment:readPayment,recoverReservationLink:recoverLink,inspectReservation:inspect,closeReservationLink:closeLink});
}

// Never call this until the owner explicitly approves live financial activation.
export function createLiveSquareHostedCheckout({env,purpose='reservation',fetcher=fetch,rideKind='excursion',shared=false}={}){
 if(env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_LIVE_PAYMENT_ENABLED!=='true'||env.EXCURSION_SHARED_DISPATCH_READY!=='true'||(shared&&!sharedLedgerEnabled(env)))throw Error('Live checkout disabled');
 return createSquareHostedCheckout({accessToken:env.SQUARE_LIVE_ACCESS_TOKEN,locationId:env.SQUARE_LIVE_LOCATION_ID,apiVersion:env.SQUARE_LIVE_API_VERSION,purpose,fetcher,rideKind,environment:'production',liveEnabled:true,shared,sharedLiveEnabled:shared&&sharedLedgerEnabled(env)});
}

