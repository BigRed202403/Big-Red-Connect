// Read-only schema/permissions diagnostic. No data, user IDs, phone numbers,
// content, provider response, or API credentials are returned.
const phone=x=>typeof x==='string'&&/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(x);
const id=(x,p)=>typeof x==='string'&&x.startsWith(p)&&/^[A-Za-z0-9_-]{3,128}$/.test(x);
export async function probeReturningSms({inboxId,apiKey,fetcher}={}){
 if(!id(inboxId,'PN')||typeof apiKey!=='string'||!apiKey||typeof fetcher!=='function')return 'unavailable';
 const headers={Authorization:apiKey,'Quo-Api-Version':'2026-03-30'};
 const read=async path=>{const r=await fetcher('https://api.quo.com'+path,{headers,method:'GET',redirect:'manual'});if(r.status!==200)throw Error('lookup unavailable');return r.json()};
 try{
  const j=await read('/messages?'+new URLSearchParams({phoneNumberId:inboxId,direction:'outgoing',limit:'20'}));
  if(!Array.isArray(j?.data)||j.data.length>20||!(j.nextCursor===null||typeof j.nextCursor==='string'))return 'unverified';
  const candidates=j.data.filter(m=>m.phoneNumberId===inboxId&&m.direction==='outgoing'&&['sent','delivered'].includes(m.status)&&phone(m.from)&&m.to?.length===1&&phone(m.to[0])&&m.from!==m.to[0]&&id(m.id,'AC')&&id(m.conversationId,'CN')&&id(m.userId,'US'));
  const seen=new Map();
  for(const m of candidates.slice(0,4)){
   let owner=seen.get(m.userId);
   if(owner===undefined){const u=(await read('/users/'+encodeURIComponent(m.userId))).data;owner=u?.id===m.userId&&u.role==='owner'&&typeof u.email==='string'&&u.email.includes('@');seen.set(m.userId,owner)}
   if(!owner)continue;
   const reply=await read('/messages?'+new URLSearchParams({phoneNumberId:inboxId,direction:'incoming',from:m.to[0],to:m.from,limit:'1'}));
   if(!Array.isArray(reply?.data)||reply.data.length!==1)continue;
   const v=reply.data[0];
   if(v.conversationId!==m.conversationId||v.from!==m.to[0]||v.to?.length!==1||v.to[0]!==m.from||v.phoneNumberId!==inboxId||v.direction!=='incoming'||v.status!=='received'||!id(v.id,'AC'))continue;
   const exact=(await read('/messages/'+encodeURIComponent(v.id)))?.data;
   if(exact?.id===v.id&&exact.conversationId===v.conversationId&&exact.phoneNumberId===inboxId&&exact.direction==='incoming'&&exact.status==='received'&&exact.from===v.from&&exact.to?.length===1&&exact.to[0]===m.from&&typeof exact.text==='string'&&exact.text===v.text&&Date.parse(exact.createdAt)===Date.parse(v.createdAt)&&Array.isArray(exact.media))return 'verified';
  }
  return 'unverified';
 }catch{return 'unavailable'}
}
