// Square Sandbox only. Trusted booking intent is supplied by the server.
// This module cannot save cards or initiate an automatic card-on-file charge.
const BASE='https://connect.squareupsandbox.com/v2';
const valid=(x,max=200)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
const money=(m,amount)=>m?.amount===amount&&m.currency==='USD';
const none=m=>m===undefined||money(m,0);
const safeLink=url=>{
 try{const u=new URL(url);return u.origin==='https://sandbox.square.link'&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/u\/[a-zA-Z0-9_-]+$/.test(u.pathname)&&url.length<=255}catch{return false}
};
export function validateReservationCheckout(intent){
 if(!valid(intent?.bookingId)||!valid(intent.bookingReference,40)||!valid(intent.idempotencyKey,192)||intent.purpose!=='reservation'||intent.amountCents!==6000||intent.authorized!==true)throw Error('Invalid authorized reservation checkout');
}
export function createSquareHostedCheckout({accessToken,locationId,apiVersion,fetcher=fetch}={}){
 if(![accessToken,locationId,apiVersion].every(x=>valid(x,500)))throw Error('Sandbox configuration required');
 async function call(path,method='GET',body){
  try{
   const r=await fetcher(BASE+path,{method,redirect:'error',headers:{Authorization:'Bearer '+accessToken,'Square-Version':apiVersion,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   if(!r.ok)throw Error();
   const data=await r.json();if(data?.errors?.length)throw Error();return data;
  }catch{throw Error('Square checkout unavailable; reconcile before retry')}
 }
 async function createReservationLink(intent){
  validateReservationCheckout(intent);
  const data=await call('/online-checkout/payment-links','POST',{
   idempotency_key:intent.idempotencyKey,
   order:{location_id:locationId,reference_id:intent.bookingReference,line_items:[{name:'Big Red Connect excursion reservation',quantity:'1',base_price_money:{amount:6000,currency:'USD'}}]},
   checkout_options:{allow_tipping:false,ask_for_shipping_address:false}
  });
  const link=data?.payment_link;
  if(!valid(link?.id)||!valid(link.order_id,192)||!safeLink(link.url))throw Error('Checkout outcome unknown; reconcile before retry');
  const order=(await call('/orders/'+encodeURIComponent(link.order_id))).order;
  if(order?.id!==link.order_id||order.location_id!==locationId||order.reference_id!==intent.bookingReference||!money(order.total_money,6000)||!['DRAFT','OPEN'].includes(order.state))throw Error('Checkout order not verified');
  return {linkId:link.id,orderId:link.order_id,url:link.url,locationId};
 }
 async function readReservationPayment(paymentId,intent,checkout){
  validateReservationCheckout(intent);
  if(!valid(paymentId)||!valid(checkout?.orderId,192)||!valid(checkout.linkId)||checkout.locationId!==locationId)throw Error('Invalid checkout identity');
  const p=(await call('/payments/'+encodeURIComponent(paymentId))).payment;
  if(p?.id!==paymentId||p.order_id!==checkout.orderId||p.location_id!==locationId||p.status!=='COMPLETED'||!money(p.amount_money,6000)||!money(p.total_money,6000)||!none(p.tip_money)||!none(p.refunded_money))throw Error('Checkout payment not verified');
  const o=(await call('/orders/'+encodeURIComponent(checkout.orderId))).order;
  if(o?.id!==checkout.orderId||o.location_id!==locationId||o.reference_id!==intent.bookingReference||!money(o.total_money,6000)||!['OPEN','COMPLETED'].includes(o.state))throw Error('Checkout order not verified');
  return {reference:p.id,orderId:o.id,linkId:checkout.linkId,locationId,amountCents:6000,method:'square',verified:true};
 }
 return Object.freeze({createReservationLink,readReservationPayment});
}
