// Owner-only review or revision-bound amendment of an existing excursion.
const path='/secure-admin/excursions/review';
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const whole=n=>Number.isSafeInteger(n)&&n>=0;
export function validExcursionPatch(p){return p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length>0&&Object.entries(p).every(([k,v])=>k==='customerName'?typeof v==='string'&&v.trim()===v&&v.length<=120:k==='contactPhone'?typeof v==='string'&&/^\+1\d{10}$/.test(v):k==='status'?['requested','confirmed'].includes(v):k==='pickupMs'?whole(v)&&v>0:k==='durationMinutes'?whole(v)&&v>=60&&v<=1440&&v%15===0:k==='passengers'?whole(v)&&v>=1&&v<=4:['pickup','dropoff','description'].includes(k)&&typeof v==='string'&&v.trim()===v&&v.length>=1&&v.length<=300);}
const json=(b,status)=>Response.json(b,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
async function bounded(req){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
 try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>2048){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
 return JSON.parse(s);
}
export function createOwnerExcursionReviewHost({origin,authenticate,dispatch,isReady}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||[authenticate,dispatch,isReady].some(f=>typeof f!=='function'))throw Error('Verified owner review required');
 return async(req,env)=>{
  const u=new URL(req.url);if(!isReady(env)||u.origin!==origin||u.pathname!==path||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='owner'||typeof actor.id!=='string'||!actor.id)return json({error:'unauthorized'},401);
  let b;try{
   b=await bounded(req);const approval=b?.action==='approve';const amend=b?.action==='amend';const keys=amend?['id','commandId','expectedRevision','action','reviewed','patch','estimateCents']:approval?['id','commandId','expectedRevision','action','reviewed','repositionMinutes']:['id','commandId','expectedRevision','action'];
   if(!b||!['approve','decline','renew','amend'].includes(b.action)||!validId(b.id)||!validId(b.commandId)||!whole(b.expectedRevision)||Object.keys(b).length!==keys.length||!keys.every(k=>Object.hasOwn(b,k))||(amend&&(b.reviewed!==true||!validExcursionPatch(b.patch)||!(b.estimateCents===null||whole(b.estimateCents))))||(approval&&(b.reviewed!==true||!whole(b.repositionMinutes)||b.repositionMinutes>180)))throw Error();
  }catch{return json({error:'invalid review'},400)}
  try{const result=await dispatch({id:actor.id,role:'owner'},b);return result?.status==='quote_changed'?json({status:'quote_changed',estimateCents:result.estimateCents},409):result?.ok===true?json({ok:true,revision:result.revision},200):json({error:'request or dispatch conflict'},409)}catch{return json({error:'review unavailable'},503)}
 };
}
