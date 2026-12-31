// Quo 2026-03-30 Standard Webhooks only. No legacy fallback or outbound API.
// https://www.quo.com/docs/2026-03-30/webhooks-signature-validation
import { normalizeRiderPhone } from './verified-phone-login.mjs';
const enc=new TextEncoder();
const maxBody=65536;
const strictId=(s,p)=>typeof s==='string'&&s.startsWith(p)&&/^[A-Za-z0-9_-]{3,128}$/.test(s);
function base64(s){
 if(typeof s!=='string'||s.length>512||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s))return null;
 try{return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}catch{return null}
}
async function readBounded(request){
 const reader=request.body?.getReader();if(!reader)return null;
 const chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBody){await reader.cancel();return null}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.length}return bytes;
}
const reply=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
export async function createQuoInboundWebhook({environment,productionReady=false,enabled,secret,origin,path='/webhooks/quo/inbound-verification',orgId,inboxId,businessPhone,acceptVerifiedMessage,acceptOrdinaryRideMessage,acceptVenueInquiry,now=Date.now}={}){
 const bytes=typeof secret==='string'&&secret.startsWith('whsec_')?base64(secret.slice(6)):null;
 if((environment!=='staging'&&!(environment==='production'&&productionReady===true))||enabled!==true||!bytes||bytes.length<24||bytes.length>64||typeof origin!=='string'||new URL(origin).origin!==origin||!origin.startsWith('https://')||path!=='/webhooks/quo/inbound-verification'||!strictId(orgId,'OR')||!strictId(inboxId,'PN')||typeof businessPhone!=='string'||normalizeRiderPhone(businessPhone)!==businessPhone||typeof acceptVerifiedMessage!=='function')throw Error('Webhook unavailable');
 const key=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['verify']);
 return async request=>{
  const url=new URL(request.url);
  if(request.method!=='POST'||url.origin!==origin||url.pathname!==path||url.search||request.headers.has('Content-Encoding')||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return reply(404);
  const id=request.headers.get('webhook-id'),stamp=request.headers.get('webhook-timestamp'),signatures=request.headers.get('webhook-signature'),t=now();
  if(!id||!/^[-_A-Za-z0-9]{1,128}$/.test(id)||!stamp||!/^\d{1,12}$/.test(stamp)||!Number.isSafeInteger(t)||Math.abs(Math.floor(t/1000)-Number(stamp))>300||!signatures||signatures.length>1024)return reply(401);
  let body;try{body=await readBounded(request)}catch{return reply(400)}if(!body)return reply(413);
  const prefix=enc.encode(id+'.'+stamp+'.'),signed=new Uint8Array(prefix.length+body.length);signed.set(prefix);signed.set(body,prefix.length);
  let valid=false;
  for(const item of signatures.split(' ')){if(!item.startsWith('v1,'))continue;const sig=base64(item.slice(3));if(sig?.length===32&&await crypto.subtle.verify('HMAC',key,sig,signed)){valid=true;break}}
  if(!valid)return reply(401);
  let e;try{e=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body))}catch{return reply(400)}
  const c=e?.data?.context,r=e?.data?.resource;
  // Ignore outgoing events, unrelated inboxes and group/media. Verification is handled first.
  if(e?.apiVersion!=='2026-03-30'||e.type!=='message.received'||c?.orgId!==orgId||c.phoneNumberId!==inboxId||!strictId(r?.id,'AC')||r.direction!=='incoming'||r.status!=='received'||!Array.isArray(r.media)||r.media.length!==0||!Array.isArray(c.recipientIdentifiers)||c.recipientIdentifiers.length!==1||c.recipientIdentifiers[0]!==businessPhone||typeof c.senderIdentifier!=='string'||normalizeRiderPhone(c.senderIdentifier)!==c.senderIdentifier||c.senderIdentifier===businessPhone||typeof r.text!=='string')return reply(204);
  const eventAt=Date.parse(r.createdAt);if(!Number.isSafeInteger(eventAt)||eventAt>t+30000||eventAt<t-300000)return reply(204);
  if(/^BRC VERIFY [a-f0-9]{32}$/.test(r.text)){
  try{await acceptVerifiedMessage({phone:c.senderIdentifier,message:r.text,eventAt});return reply(204)}catch{return reply(503)}
  }
  // Malformed/alternate verification attempts must not be forwarded either.
  if(/\b(?:verify|verification|code)\b/i.test(r.text))return reply(204);
  // Venue intake never reaches Sona/ordinary fallback when it recognizes a
  // private keyword. Retry only a failed durable venue journal write.
  if(typeof acceptVenueInquiry==='function'){
   try{if(await acceptVenueInquiry({id:r.id,phone:c.senderIdentifier,text:r.text,eventAt})===true)return reply(204)}catch{return reply(503)}
  }
  if(typeof acceptOrdinaryRideMessage!=='function')return reply(204);
  // This callback is optional, private, and MUST fail closed. A fallback failure
  // never changes Rider Hub verification handling or causes webhook delivery retries.
  try{await acceptOrdinaryRideMessage({id:r.id,phone:c.senderIdentifier,text:r.text,eventAt})}catch{}
  return reply(204);
 };
}
