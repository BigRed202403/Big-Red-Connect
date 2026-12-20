const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export function createExcursionCancellationHost({origin,role,authenticate,dispatch,isReady}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||!['owner','rider'].includes(role)||[authenticate,dispatch,isReady].some(f=>typeof f!=='function'))throw Error('Verified cancellation service required');
 const path=(role==='owner'?'/secure-admin':'/secure-rider')+'/excursions/cancel';
 return async(req,env)=>{
  const u=new URL(req.url);if(!isReady(env)||u.origin!==origin||u.pathname!==path||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!==role||typeof actor.id!=='string'||!actor.id)return json({error:'unauthorized'},401);
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>1024){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
   b=JSON.parse(s);if(!b||Object.keys(b).length!==3||!id(b.id)||!id(b.commandId)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)throw Error();
  }catch{return json({error:'invalid request'},400)}
  try{const r=await dispatch({id:actor.id,role},b);if(r?.ok!==true)return json({error:'cancellation unavailable'},409);return json({ok:true,revision:r.revision,refundDueCents:r.booking.refundDueCents,refundStatus:r.booking.refundStatus},200)}catch{return json({error:'cancellation unavailable'},503)}
 };
}
