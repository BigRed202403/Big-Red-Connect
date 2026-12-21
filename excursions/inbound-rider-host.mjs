// Gated HTTP boundary. Staging requires owner Access; production uses a dedicated path. Supply the existing reviewed-session service and
// trusted client-key resolver. Mount on a dedicated same-origin login host only.
import { InboundVerificationRateLimitError } from './inbound-rider-verification.mjs';
const headers={'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{...headers,...extra}});
const asset=(text,type)=>new Response(text,{headers:{...headers,'Content-Type':type}});
const hidden=()=>json({error:'not found'},404);
async function input(req,fields){
 if(req.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const reader=req.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>512){await reader.cancel();throw Error()}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const v of chunks){bytes.set(v,offset);offset+=v.length}
 const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==fields.length||!fields.every(f=>Object.hasOwn(data,f)&&typeof data[f]==='string'))throw Error();
 return data;
}
const page='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Big Red Connect | Verify phone</title><link rel="stylesheet" href="/inbound-login.css"><main><h1>Big Red Connect</h1><p>Verify your phone to sign in. Only send a verification text you requested on this page.</p><form id="start"><label for="phone">Your phone number</label><input type="tel" id="phone" autocomplete="tel" inputmode="tel" maxlength="32" required><button>Verify my phone</button></form><section id="check" hidden><p>Send the prefilled text to Big Red Connect, then return to this same tab without closing it.</p><a id="send">Open Messages</a><button id="finish">I sent the text — sign in</button><button id="restart">Start over</button></section><section id="signed" hidden><p>Signed in securely.</p><button id="logout">Sign out</button></section><p id="status" role="status" aria-live="polite"></p></main><script src="/inbound-login.js" defer></script></html>';
const css='*{box-sizing:border-box}body{background:#111;color:#fff;font:16px system-ui;margin:0}main{max-width:32rem;margin:auto;padding:24px}h1{color:#ff5555}label,input,button,a{display:block;width:100%;margin:12px 0}input,button,a{font:inherit;padding:14px;border-radius:8px;border:1px solid #888}button,a{background:#c71924;color:white;font-weight:bold;min-height:48px;text-align:center;text-decoration:none}button:disabled{opacity:.6}[hidden]{display:none!important}';
const script=`const $=id=>document.getElementById(id);let pending=null;
const key='brc-inbound-pending-v1';
function status(s){$('status').textContent=s}
function reset(){pending=null;try{sessionStorage.removeItem(key)}catch{}$('check').hidden=true;$('signed').hidden=true;$('start').hidden=false;$('send').removeAttribute('href')}
function show(p){pending=p;$('start').hidden=true;$('signed').hidden=true;$('check').hidden=false;const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);$('send').href='sms:'+p.recipient+(ios?'&':'?')+'body='+encodeURIComponent(p.message)}
async function post(path,body){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',body:JSON.stringify(body)});if(!r.ok){const error=Error();error.status=r.status;throw error}return r.json()}
function signed(){reset();$('start').hidden=true;$('signed').hidden=false;status('Signed in.')}
$('start').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{const phone=$('phone').value;const p=await post('/inbound/begin',{phone});p.phone=phone;try{sessionStorage.setItem(key,JSON.stringify(p))}catch{}show(p);status('Open Messages and send the verification text.')}catch(e){status(e.status===429?'Verification is temporarily limited. Wait at least one minute before trying again. After three requests, wait 15 minutes.':'Unable to start verification. Check your phone number or try again later.')}finally{button.disabled=false}};
$('finish').onclick=async()=>{if(!pending)return;if(Date.now()>=pending.expiresAt){reset();status('Verification expired. Start again.');return}const b=$('finish');b.disabled=true;try{await post('/inbound/finish',{phone:pending.phone,browserToken:pending.browserToken});signed()}catch{status('Text not verified yet. Confirm it was sent from your phone, then try again. If you still cannot sign in, text RED for help.')}finally{b.disabled=false}};
$('restart').onclick=()=>{reset();status('Wait at least one minute before starting again. After three requests, wait 15 minutes.')};$('logout').onclick=async()=>{try{await post('/inbound/logout',{});reset();status('Signed out.')}catch{status('Sign out unsuccessful. Try again.')}};
try{const p=JSON.parse(sessionStorage.getItem(key));if(p&&p.expiresAt>Date.now()&&/^\\+1[0-9]{10}$/.test(p.recipient)&&/^BRC VERIFY [a-f0-9]{32}$/.test(p.message)&&/^[a-f0-9]{64}$/.test(p.browserToken)&&typeof p.phone==='string')show(p);else reset()}catch{reset()}
fetch('/inbound/session',{credentials:'same-origin',cache:'no-store'}).then(r=>{if(r.ok)signed()}).catch(()=>{});
// Production-only renewal on genuine foreground activity; serialize with logout.
if(location.pathname==='/secure-rider/login'){
 let lastRenew=0,renewing=null,signingOut=false;
 const activity=()=>{if(document.visibilityState!=='visible'||$('signed').hidden||signingOut||renewing||Date.now()-lastRenew<300000)return;lastRenew=Date.now();renewing=post('/inbound/renew',{}).catch(()=>{}).finally(()=>{renewing=null})};
 for(const event of ['pointerdown','keydown','touchstart'])document.addEventListener(event,activity,{passive:true});
 const logout=$('logout').onclick;$('logout').onclick=async()=>{if(signingOut)return;signingOut=true;try{if(renewing)await renewing;await logout()}finally{signingOut=false}};
}
`;
export function createInboundRiderHost({environment,productionReady=false,enabled,origin,login,sessions,authenticateOwner,resolveClientKey,continueToHub=false}={}){
 const live=environment==='production'&&productionReady===true;
 const prefix=live?'/secure-rider/login':'';
 const root=prefix||'/';
 if((environment!=='staging'&&!live)||enabled!==true||typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||typeof login?.begin!=='function'||!['issue','authenticate','revoke'].every(k=>typeof sessions?.[k]==='function')||(!live&&typeof authenticateOwner!=='function')||typeof resolveClientKey!=='function')throw Error('Host unavailable');
 return async req=>{
  const u=new URL(req.url),site=req.headers.get('Sec-Fetch-Site'),from=req.headers.get('Origin');
  if(u.origin!==origin||u.search||site==='cross-site'&&!(req.method==='GET'&&u.pathname===root&&req.headers.get('Sec-Fetch-Mode')==='navigate')||from!==null&&from!==origin)return hidden();
  if(!live){try{if((await authenticateOwner(req))?.role!=='owner')return hidden()}catch{return hidden()}}
  if(req.method==='GET'){
   if(u.pathname===root)return asset(live?page.replaceAll('/inbound-login',prefix+'/inbound-login').replace('<button id="logout">',''+(continueToHub?'<a href="/rider/rider.html">Continue to Rider Hub</a>':'')+'<button id="logout">'):page,'text/html; charset=utf-8');
   if(u.pathname===prefix+'/inbound-login.css')return asset(css,'text/css; charset=utf-8');
   if(u.pathname===prefix+'/inbound-login.js')return asset(live?script.replaceAll('/inbound/',prefix+'/inbound/').replace('brc-inbound-pending-v1','brc-live-inbound-pending-v1'):script,'text/javascript; charset=utf-8');
   if(u.pathname===prefix+'/inbound/session')return await sessions.authenticate(req)?json({ok:true}):json({error:'Not signed in'},401);
   return hidden();
  }
  if(req.method!=='POST'||from!==origin)return hidden();
  try{
   if(u.pathname===prefix+'/inbound/begin')return json(await login.begin(await input(req,['phone']),await resolveClientKey(req)));
   if(u.pathname===prefix+'/inbound/finish'){const r=await sessions.issue(await input(req,['phone','browserToken']));return json({ok:true},200,{'Set-Cookie':r.setCookie})}
   if(live&&u.pathname===prefix+'/inbound/renew'&&typeof sessions.renew==='function'){await input(req,[]);if(!await sessions.authenticate(req))return json({error:'Not signed in'},401);const r=await sessions.renew(req);return r?json({ok:true},200,{'Set-Cookie':r.setCookie}):json({error:'Not signed in'},401)}
   if(u.pathname===prefix+'/inbound/logout'){await input(req,[]);const r=await sessions.revoke(req);return json({ok:true},200,{'Set-Cookie':r.setCookie})}
  }catch(e){if(u.pathname===prefix+'/inbound/begin'&&e instanceof InboundVerificationRateLimitError)return json({error:'Verification temporarily limited'},429);return json({error:'Verification unavailable'},401)}
  return hidden();
 };
}
