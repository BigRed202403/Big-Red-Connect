import {FALLBACK_TEXT} from './sms-fallback.mjs';
import {RETURNING_TEXT,LEGACY_RETURNING_TEXT} from './sms-returning-fallback.mjs';
const phone=p=>typeof p==='string'&&/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(p);
const inbox=p=>typeof p==='string'&&/^PN[A-Za-z0-9_-]{1,126}$/.test(p);
const recentMs=3*60*60*1000;
const identifier=(x,p)=>typeof x==='string'&&x.startsWith(p)&&/^[A-Za-z0-9_-]{3,128}$/.test(x);
export function createQuoSmsAdapter({apiKey,inboxId,businessPhone,fetcher=fetch,now=Date.now,reportSend=(...args)=>console.info(...args)}={}){
 if(typeof apiKey!=='string'||!apiKey||!inbox(inboxId)||!phone(businessPhone)||typeof fetcher!=='function')throw Error('SMS adapter unavailable');
 const headers={Authorization:apiKey,'Quo-Api-Version':'2026-03-30'};
 async function request(url,opts){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),2000);
  try{return await fetcher(url,{...opts,redirect:'manual',signal:ctl.signal})}finally{clearTimeout(timer)}
 }
 async function latestOutbound(to){
   if(!phone(to)||to===businessPhone)return null;
   const query=new URLSearchParams({phoneNumberId:inboxId,to,direction:'outgoing',limit:'1'});
   try{
    const r=await request('https://api.quo.com/messages?'+query,{headers});
    if(r.status!==200)return null;
    const j=await r.json();
    if(!Array.isArray(j?.data)||j.data.length>1||!(j.nextCursor===null||typeof j.nextCursor==='string'))return null;
    if(j.data.length===0)return j.nextCursor===null?{empty:true}:null;
    const m=j.data[0],at=Date.parse(m.createdAt);
    if(m.phoneNumberId!==inboxId||m.direction!=='outgoing'||m.from!==businessPhone||m.to?.length!==1||m.to[0]!==to||!Number.isSafeInteger(at)||at>now()+30000)return null;
    return {message:m,at};
   }catch{return null}
 }
 async function readInbound(id){
  if(!identifier(id,'AC'))return null;
  try{
   const r=await request('https://api.quo.com/messages/'+encodeURIComponent(id),{headers});
   if(r.status!==200)return null;
   const m=(await r.json())?.data,at=Date.parse(m?.createdAt);
   if(m?.id!==id||m.phoneNumberId!==inboxId||m.direction!=='incoming'||m.status!=='received'||!phone(m.from)||m.from===businessPhone||m.to?.length!==1||m.to[0]!==businessPhone||typeof m.text!=='string'||!Number.isSafeInteger(at)||!identifier(m.conversationId,'CN')||!Array.isArray(m.media)||m.media.length!==0)return null;
   return {id,phone:m.from,text:m.text,eventAt:at,conversationId:m.conversationId};
  }catch{return null}
 }
 return {
  readInbound,
  async getRecentOutbound(to,eventAt){
   if(!Number.isSafeInteger(eventAt))return null;
   const result=await latestOutbound(to);
   return result===null?null:result.empty?false:result.at>=Math.min(eventAt,now())-recentMs;
  },
  async returningThreadEvidence(event,{ownerAcceptance=false}={}){
   // A previous human owner message on this exact conversation establishes
   // that native new-lead Sona is not being triggered by this incoming SMS.
   // A saved contact or a different/recreated thread is not enough.
   if(!phone(event?.phone)||event.phone===businessPhone||!identifier(event.id,'AC')||!Number.isSafeInteger(event.eventAt))return null;
   try{
    const m=await readInbound(event.id);
    if(!m||m.phone!==event.phone||m.text!==event.text||m.eventAt!==event.eventAt)return null;
    const previous=await latestOutbound(event.phone);
    if(!previous||previous.empty)return false;
    const p=previous.message;
    if(previous.at>=Math.min(event.eventAt,now())-recentMs||p.conversationId!==m.conversationId||!['sent','delivered'].includes(p.status)||!identifier(p.id,'AC'))return false;
    // A known previous BRC automated reply is not evidence of a human reply.
    // For the exact owner-controlled challenge, an old established thread is
    // sufficient with the owner's explicit independent-responder isolation.
    if([FALLBACK_TEXT,RETURNING_TEXT,LEGACY_RETURNING_TEXT].includes(p.text))return ownerAcceptance===true;
    if(typeof p.text!=='string'||!p.text.trim()||!identifier(p.userId,'US'))return false;
    const u=await request('https://api.quo.com/users/'+encodeURIComponent(p.userId),{headers});
    if(u.status!==200)return null;
    const user=(await u.json())?.data;
    return user?.id===p.userId&&user.role==='owner'&&typeof user.email==='string'&&user.email.includes('@');
   }catch{return null}
  },
  async send({to,text}){
   // Only fixed labels and bounded HTTP statuses reach logs. Do not log
   // response bodies, error details, payloads, phone numbers or credentials.
   const report=(category,status)=>{
    if(text!==RETURNING_TEXT)return;
    try{reportSend('brc-returning-provider-send-status',category,Number.isInteger(status)&&status>=100&&status<=599?status:'none')}catch{}
   };
   if(!phone(to)||to===businessPhone||![FALLBACK_TEXT,RETURNING_TEXT].includes(text)){
    report('invalid-arguments');throw Error('SMS rejected');
   }
   let r;
   try{r=await request('https://api.quo.com/messages',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({content:text,from:inboxId,to:[to]})})}
   catch(error){report(error?.name==='AbortError'?'abort':'transport');throw error}
   // 202 means accepted, not proof of delivery. Never retry an uncertain response.
   report(r.status===202?'accepted':'http-rejected',r.status);
   if(r.status!==202)throw Error('SMS not accepted');
  }
 };
}
