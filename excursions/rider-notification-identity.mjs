// Isolated integration seam. Not mounted by the current staging or production Worker.
// The application session is the authority; notification identity is never authentication.
// The verified identity adapter must preserve the existing canonical riderId.
const path='/secure-rider/notification-identity';
const json=(body,status)=>Response.json(body,{status,headers:{
 'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'
}});
const validRiderId=id=>typeof id==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(id);
export function createRiderNotificationIdentityHost({sessions,origin}={}){
 if(typeof sessions?.authenticate!=='function'||typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin)throw Error('Trusted rider session and HTTPS origin required');
 return async(request,env)=>{
  const url=new URL(request.url);
  if(env?.EXCURSION_ENVIRONMENT!=='staging'||env.EXCURSION_VERIFIED_NOTIFICATION_IDENTITY_ENABLED!=='true'||url.origin!==origin||url.pathname!==path||url.search)return json({error:'not found'},404);
  if(request.method!=='GET')return json({error:'method not allowed'},405);
  const requestOrigin=request.headers.get('Origin');
  if((requestOrigin!==null&&requestOrigin!==origin)||request.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'forbidden'},403);
  let actor;
  try{actor=await sessions.authenticate(request)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!validRiderId(actor.id))return json({error:'unauthorized'},401);
  // No phone, profile fields, provider credentials, or client-supplied aliases.
  return json({externalId:actor.id},200);
 };
}
