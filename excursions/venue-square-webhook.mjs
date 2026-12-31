// Square signed event is only a wakeup for independent verification. Never trust amounts or payment IDs in events.
export const venueSquareWebhookPath='/webhooks/square/venue-billing';
const reply=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
export function createVenueSquareWebhook({origin,secret,dispatch}){
 return async req=>{
  const url=origin+venueSquareWebhookPath;
  if(req.url!==url||req.method!=='POST'||typeof secret!=='string'||secret.length<16||!req.body)return reply(404);
  try{
   const rd=req.body.getReader(),parts=[];let size=0;
   try{while(true){const {done,value}=await rd.read();if(done)break;size+=value.length;if(size>65536){await rd.cancel();return reply(413)}parts.push(value)}}finally{rd.releaseLock()}
   const prefix=new TextEncoder().encode(url),bytes=new Uint8Array(prefix.length+size);bytes.set(prefix);let offset=prefix.length;for(const part of parts){bytes.set(part,offset);offset+=part.length}
   const supplied=req.headers.get('x-square-hmacsha256-signature');if(!supplied||supplied.length>100)return reply(401);
   let sig;try{sig=Uint8Array.from(atob(supplied),c=>c.charCodeAt(0))}catch{return reply(401)}
   const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
   if(!await crypto.subtle.verify('HMAC',key,sig,bytes))return reply(401);
   let event;try{event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(prefix.length)))}catch{return reply(400)}
   if(!['invoice.payment_made','invoice.refunded','invoice.updated','invoice.canceled'].includes(event.type))return reply(204);
   const valid=s=>typeof s==='string'&&/^[-a-zA-Z0-9_:]{1,200}$/.test(s);
   const invoiceId=event.data?.object?.invoice?.id;
   if(!valid(event.event_id)||!valid(event.merchant_id)||!valid(invoiceId)||event.data.id!==invoiceId)return reply(400);
   const result=await dispatch({id:event.event_id,merchantId:event.merchant_id,invoiceId});
   return reply(['review_pending','busy','unavailable'].includes(result?.status)?503:204);
  }catch{return reply(503)}
 };
}
