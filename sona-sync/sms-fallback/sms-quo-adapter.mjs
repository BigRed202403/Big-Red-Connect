import {FALLBACK_TEXT} from './sms-fallback.mjs';
const phone=p=>typeof p==='string'&&/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(p);
const inbox=p=>typeof p==='string'&&/^PN[A-Za-z0-9_-]{1,126}$/.test(p);
const recentMs=3*60*60*1000;
export function createQuoSmsAdapter({apiKey,inboxId,businessPhone,fetcher=fetch,now=Date.now}={}){
 if(typeof apiKey!=='string'||!apiKey||!inbox(inboxId)||!phone(businessPhone)||typeof fetcher!=='function')throw Error('SMS adapter unavailable');
 const headers={Authorization:apiKey,'Quo-Api-Version':'2026-03-30'};
 async function request(url,opts){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),2000);
  try{return await fetcher(url,{...opts,redirect:'manual',signal:ctl.signal})}finally{clearTimeout(timer)}
 }
 return {
  async getRecentOutbound(to,eventAt){
   if(!phone(to)||to===businessPhone||!Number.isSafeInteger(eventAt))return null;
   const query=new URLSearchParams({phoneNumberId:inboxId,to,direction:'outgoing',limit:'1'});
   try{
    const r=await request('https://api.quo.com/messages?'+query,{headers});
    if(r.status!==200)return null;
    const j=await r.json();
    if(!Array.isArray(j?.data)||j.data.length>1||!(j.nextCursor===null||typeof j.nextCursor==='string'))return null;
    if(j.data.length===0)return j.nextCursor===null?false:null;
    const m=j.data[0],at=Date.parse(m.createdAt);
    if(m.phoneNumberId!==inboxId||m.direction!=='outgoing'||m.from!==businessPhone||m.to?.length!==1||m.to[0]!==to||!Number.isSafeInteger(at)||at>now()+30000)return null;
    return at>=Math.min(eventAt,now())-recentMs;
   }catch{return null}
  },
  async send({to,text}){
   if(!phone(to)||to===businessPhone||text!==FALLBACK_TEXT)throw Error('SMS rejected');
   const r=await request('https://api.quo.com/messages',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({content:text,from:inboxId,to:[to]})});
   // 202 means accepted, not proof of delivery. Never retry an uncertain response.
   if(r.status!==202)throw Error('SMS not accepted');
  }
 };
}
