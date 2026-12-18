// Isolated session exchange; no identity proof issuance on public routes.
// Same-origin HTTPS and feature gating are required. Never log request bodies.
const json=(body,status,extra={})=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
async function readProof(request){
 const reader=request.body?.getReader();if(!reader)return null;
 const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>512){await reader.cancel();return null}raw+=decoder.decode(value,{stream:true})}
  raw+=decoder.decode();
  const b=JSON.parse(raw);
  return b&&typeof b==='object'&&Object.keys(b).length===1&&typeof b.proof==='string'&&/^[a-f0-9]{64}$/.test(b.proof)?b.proof:null;
 }catch{return null}
}
export function createRiderSessionHost({sessions,origin}={}){
 if(typeof sessions?.issue!=='function'||typeof sessions?.revoke!=='function'||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('Trusted session services required');
 return async(request,env)=>{
  const u=new URL(request.url),path=u.pathname;
  if(u.origin!==origin||u.search||!['/secure-rider/session','/secure-rider/logout'].includes(path)||env?.EXCURSION_RIDER_ENABLED!=='true')return json({error:'not found'},404);
  if(request.method!=='POST')return json({error:'method not allowed'},405);
  if(request.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  if(path.endsWith('/logout')){
   try{const r=await sessions.revoke(request);return json({ok:true},200,{'Set-Cookie':r.setCookie})}catch{return json({error:'logout unavailable'},503)}
  }
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return json({error:'JSON required'},415);
  const proof=await readProof(request);if(!proof)return json({error:'invalid proof'},400);
  try{const r=await sessions.issue(proof);return json({ok:true},200,{'Set-Cookie':r.setCookie})}catch{return json({error:'authentication failed'},401)}
 };
}
