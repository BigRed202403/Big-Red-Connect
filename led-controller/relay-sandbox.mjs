// Sandbox only. Append this module to the existing sandbox Worker and route /relay/* and /command-center-test/relay to relayFetch(request, env). Bind LED_RELAY to LedRelay with a sqlite DO migration. Never deploy to production.

import { DurableObject } from "cloudflare:workers";
const RELAY_ROLES = ["front","rear-large","rear-small"];
const RELAY_TTL=600000, RELAY_FRESH=15000, RELAY_CMD_TTL=35000;
const relayHex = v => typeof v === "string" && /^[a-f0-9]{32}$/.test(v);
function relayTransition(s,b,now){
  const fail=(status,error)=>({state:s,status,body:{error}});
  if (!relayHex(b.client)) return fail(400,"Invalid client");
  if (s && s.expires<=now) return fail(410,"Session expired; create a new pairing");
  if (!s){
    if(b.action!=="create")return fail(404,"Pairing not found");
    s={controller:b.client,expires:now+RELAY_TTL,gateway:null,command:null,seen:[],closed:false};
  }
  if(s.closed)return fail(410,"Session closed");
  const c=s.command;
  if(c && ["pending","claimed"].includes(c.status) && c.expires<=now)c.status=c.status==="claimed"?"uncertain":"expired";
  const online=()=>!!s.gateway && s.gateway.at+RELAY_FRESH>now;
  const snapshot=()=>({expires:s.expires,online:online(),roles:online()?s.gateway.roles:[],command:s.command});
  const ok=(body=snapshot())=>({state:s,status:200,body});
  if(["create","status","submit","close"].includes(b.action)){
    if(s.controller!==b.client)return fail(403,"Controller mismatch");
    if(b.action==="close"){s.closed=true;if(c&&["pending","claimed"].includes(c.status))c.status=c.status==="claimed"?"uncertain":"expired";return ok({closed:true});}
    if(b.action==="submit"){
      if(b.kind!=="gatt-diagnostic"||!RELAY_ROLES.includes(b.role)||!relayHex(b.id))return fail(400,"Only GATT diagnostics are enabled");
      if(c && c.id===b.id)return ok();
      if(s.seen.includes(b.id)||s.seen.length>=100)return fail(409,"Duplicate command or session command limit");
      if(c && ["pending","claimed"].includes(c.status))return fail(409,"A diagnostic is already active");
      if(!online()||!s.gateway.roles.includes(b.role))return fail(409,"Gateway not ready for this sign");
      s.seen.push(b.id);s.command={id:b.id,kind:b.kind,role:b.role,status:"pending",expires:Math.min(s.expires,now+RELAY_CMD_TTL)};
    }
    return ok();
  }
  if(b.action==="poll"){
    if(!Array.isArray(b.roles)||b.roles.length>3||b.roles.some(x=>!RELAY_ROLES.includes(x))||new Set(b.roles).size!==b.roles.length)return fail(400,"Invalid signs");
    if(s.gateway && s.gateway.id!==b.client)return fail(409,"Another gateway owns this pairing. Create a new pairing to switch.");
    s.gateway={id:b.client,at:now,roles:b.roles};
    let claim=null;
    if(c && c.status==="pending" && b.roles.includes(c.role)){
      c.status="claimed";c.gateway=b.client;claim={id:c.id,kind:c.kind,role:c.role,expires:c.expires};
    }
    return ok({expires:s.expires,claim});
  }
  if(!s.gateway||s.gateway.id!==b.client)return fail(403,"Gateway mismatch");
  if(b.action==="stop"){
    s.gateway.at=0;s.gateway.roles=[];
    if(c&&["pending","claimed"].includes(c.status))c.status=c.status==="claimed"?"uncertain":"expired";
    return ok();
  }
  if(b.action==="ack"){
    if(!c||c.id!==b.id||c.gateway!==b.client||c.status!=="claimed")return fail(409,"No active claim");
    if(!["gatt_verified","failed"].includes(b.result))return fail(400,"Invalid acknowledgement");
    c.status=b.result;c.acknowledged=now;return ok();
  }
  return fail(400,"Unknown action");
}
export class LedRelay extends DurableObject {
  async action(b){
    const storage=this.ctx.storage;
    const result=await storage.transaction(async tx=>{
      const previous=await tx.get("room");
      const r=relayTransition(previous,b,Date.now());
      if(r.state)await tx.put("room",r.state);
      return {status:r.status,body:r.body,alarm:r.state?.expires};
    });
    if(b.action==="create"&&result.status===200&&result.alarm)await storage.setAlarm(result.alarm+60000);
    return {status:result.status,body:result.body};
  }
  async alarm(){await this.ctx.storage.deleteAll();}
}
const RELAY_HEAD={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'","Permissions-Policy":"bluetooth=(self)"};
function relayJson(body,status=200){return Response.json(body,{status,headers:RELAY_HEAD});}
async function relayFetch(r,env){
  const u=new URL(r.url);
  if(r.method==="GET"&&["/relay/control","/command-center-test/relay","/relay/gateway"].includes(u.pathname)){
    return new Response(relayPage(u.pathname==="/relay/gateway"),{headers:{...RELAY_HEAD,"Content-Type":"text/html; charset=utf-8"}});
  }
  if(u.pathname!=="/relay/api"||r.method!=="POST")return relayJson({error:"Not found"},404);
  if(r.headers.get("Origin")!==u.origin)return relayJson({error:"Origin mismatch"},403);
  const token=(r.headers.get("Authorization")||"").replace(/^Bearer /,"");
  if(!relayHex(token))return relayJson({error:"Pairing required"},401);
  if(!/^application\/json(?:;|$)/i.test(r.headers.get("Content-Type")||""))return relayJson({error:"JSON required"},415);
  let b;try{const reader=r.body?.getReader();if(!reader)throw Error();let n=0,parts=[];while(true){const x=await reader.read();if(x.done)break;n+=x.value.length;if(n>1024){await reader.cancel();return relayJson({error:"Request too large"},413);}parts.push(x.value);}const bytes=new Uint8Array(n);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}b=JSON.parse(new TextDecoder().decode(bytes));if(!b||typeof b!=="object"||Array.isArray(b))throw Error();}catch{return relayJson({error:"Invalid JSON"},400);}
  if(!relayHex(b.client)||!["create","status","submit","close","poll","stop","ack"].includes(b.action))return relayJson({error:"Invalid request"},400);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,"0")).join("");
  try{const result=await env.LED_RELAY.getByName(hash).action(b);return relayJson(result.body,result.status);}catch{return relayJson({error:"Relay temporarily unavailable"},503);}
}
function relayPage(gateway){
return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BRC LED relay</title><style>body{background:#101114;color:#f7f7f7;font:17px system-ui;max-width:700px;margin:0 auto;padding:22px}h1{margin:8px 0}a{color:#ff9b9d}section{border:1px solid #48484d;border-radius:14px;padding:16px;margin:16px 0}button,input,select{font:inherit;border-radius:8px;padding:12px;background:#24262b;color:white;border:1px solid #777;max-width:100%;box-sizing:border-box}button{margin:5px 2px;cursor:pointer}button.primary{background:#a32229;border-color:#c7484d}button:disabled{opacity:.45}input{width:100%}p{line-height:1.5}pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#ddd}small{color:#bbb}label{display:block;margin:8px 0}#status{min-height:2em}ul{padding-left:24px}</style><header><small>BIG RED COMMAND CENTER · SANDBOX</small><h1>'+ (gateway?'Bluetooth gateway':'LED relay control') +'</h1><p>Read-only diagnostics. No sign content, power, brightness or settings will be changed. Test while parked.</p></header><section><label for="token">Temporary pairing code</label><input id="token" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="32-character code" '+(gateway?'':'readonly')+'>'+ (gateway?'<p id="ble"></p><label for="role">Identify the sign you are choosing</label><select id="role"><option value="front">Front · 96 × 16</option><option value="rear-large">Large rear · 64 × 16</option><option value="rear-small">Small rear · 32 × 16</option></select><button id="choose">Choose Bluetooth device</button><ul id="devices"></ul><label><input id="parked" type="checkbox" style="width:auto"> Parked and ready for read-only diagnostics</label><button id="start" class="primary">Arm gateway</button><button id="stop">Stop gateway</button>':'<button id="create" class="primary">New pairing (10 min)</button><button id="copy">Copy code</button><p>Open the <a href="/relay/gateway" target="_blank" rel="noopener">gateway page</a> separately in Safari + Beacio or Bluefy and paste this code. Keep the gateway visible if possible.</p><label for="role">Target sign</label><select id="role"><option value="front">Front · 96 × 16</option><option value="rear-large">Large rear · 64 × 16</option><option value="rear-small">Small rear · 32 × 16</option></select><button id="send" class="primary" disabled>Run Bluetooth diagnostic</button><button id="close">Close pairing</button>')+'</section><section><strong>Relay status</strong><pre id="status" role="status">Not paired.</pre></section><p><a href="/command-center-test/">Back to Command Center test</a> · <a href="/">Validated direct controller</a></p><script>'+relayClient(gateway)+'</script></html>';
}
function relayClient(gateway){return "const gateway="+JSON.stringify(gateway)+";"+RELAY_CLIENT_JS;}
const RELAY_CLIENT_JS="\nconst $=id=>document.getElementById(id), status=$(\"status\"), token=$(\"token\");\nconst key=gateway?\"brc-relay-gateway\":\"brc-relay-control\";\nconst random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,\"0\")).join(\"\");\nconst labels={front:\"Front\",\"rear-large\":\"Large rear\",\"rear-small\":\"Small rear\"};\nconst service=\"0000fff0-0000-1000-8000-00805f9b34fb\", characteristic=\"0000fff1-0000-1000-8000-00805f9b34fb\";\nlet client=random(), armed=false, busy=false, expires=0, timer=null, ready=[], devices=new Map();\nfunction show(t){status.textContent=t;}\nfunction save(){try{sessionStorage.setItem(key,JSON.stringify({client,token:token.value}));}catch{}}\nfunction restore(){try{const d=JSON.parse(sessionStorage.getItem(key)||\"null\");if(d&&/^[a-f0-9]{32}$/.test(d.client)&&/^[a-f0-9]{32}$/.test(d.token)){client=d.client;token.value=d.token;}}catch{}}\nfunction forget(){try{sessionStorage.removeItem(key);}catch{}}\nasync function api(action,extras={}){\n const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),10000);\n try{const r=await fetch(\"/relay/api\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\",\"Authorization\":\"Bearer \"+token.value.trim()},body:JSON.stringify({action,client,...extras}),cache:\"no-store\",signal:controller.signal});\n const b=await r.json();if(!r.ok){const e=new Error(b.error||\"Relay error\");e.code=r.status;throw e;}return b;}finally{clearTimeout(timeout);}\n}\nfunction render(b){\n expires=b.expires;ready=b.roles||[];\n const c=b.command;\n show((b.online?\"Gateway ready: \"+ready.map(x=>labels[x]).join(\", \"):\"Gateway offline or not armed\")+\"\\nSession ends: \"+new Date(expires).toLocaleTimeString()+(c?\"\\nLast diagnostic: \"+labels[c.role]+\" — \"+({gatt_verified:\"GATT verified (service and characteristic found)\",failed:\"Failed on gateway\",pending:\"Waiting for gateway\",claimed:\"Gateway checking Bluetooth\",uncertain:\"Outcome unknown; no automatic retry\",expired:\"Expired before execution\"}[c.status]||c.status):\"\"));\n $(\"send\").disabled=!b.online||!ready.includes($(\"role\").value)||!!(c&&[\"pending\",\"claimed\"].includes(c.status));\n}\nasync function refresh(){\n if(busy||!token.value||document.hidden)return;busy=true;\n try{render(await api(\"status\"));}catch(e){$(\"send\").disabled=true;show(e.message);if([404,410,403].includes(e.code)){forget();clearInterval(timer);}}finally{busy=false;}\n}\nfunction runControl(){clearInterval(timer);timer=setInterval(refresh,3000);}\nfunction withTimeout(p,ms){let timer;return Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error(\"Bluetooth timed out\")),ms))]).finally(()=>clearTimeout(timer));}\nfunction showDevices(){\n $(\"devices\").replaceChildren();\n for(const [role,d] of devices){const li=document.createElement(\"li\");li.textContent=labels[role]+\" — \"+(d.name||\"Unnamed device\")+\" (selected locally)\";$(\"devices\").append(li);}\n $(\"choose\").disabled=armed||!navigator.bluetooth?.requestDevice;$(\"start\").disabled=armed||!devices.size;\n token.readOnly=armed;\n}\nasync function diagnose(claim){\n const d=devices.get(claim.role);if(!armed||document.hidden||!d||Date.now()>=claim.expires)return \"failed\";\n try{\n  const server=d.gatt.connected?d.gatt:await withTimeout(d.gatt.connect(),10000);\n  if(!armed||document.hidden||Date.now()>=claim.expires)return \"failed\";\n  const s=await withTimeout(server.getPrimaryService(service),7000);\n  await withTimeout(s.getCharacteristic(characteristic),5000);\n  return armed&&!document.hidden&&Date.now()<claim.expires?\"gatt_verified\":\"failed\";\n }catch(e){show(\"Bluetooth diagnostic failed: \"+e.message);return \"failed\";}\n finally{try{if(d.gatt.connected)d.gatt.disconnect();}catch{}}\n}\nasync function poll(){\n if(!armed||busy||document.hidden)return;\n busy=true;try{\n const b=await api(\"poll\",{roles:[...devices.keys()]});expires=b.expires;\n if(!armed)return;\n if(b.claim){show(\"Checking \"+labels[b.claim.role]+\"…\");const result=await diagnose(b.claim);try{await api(\"ack\",{id:b.claim.id,result});show(labels[b.claim.role]+\": \"+(result===\"gatt_verified\"?\"GATT verified\":\"Diagnostic failed\")+\"\\nGateway armed; awaiting next request.\");}catch(e){show(\"Acknowledgment not confirmed: \"+e.message+\"\\nNo automatic replay.\");}}\n else if(!status.textContent.includes(\"GATT verified\")&&!status.textContent.includes(\"Diagnostic failed\"))show(\"Gateway armed. \"+devices.size+\" sign(s) available. Keep this page visible.\");\n }catch(e){show(\"Relay: \"+e.message);if([404,410,403,409].includes(e.code)){armed=false;clearInterval(timer);showDevices();}}finally{busy=false;}\n}\nrestore();\nif(gateway){\n $(\"ble\").textContent=navigator.bluetooth?.requestDevice?\"Bluetooth API detected.\":\"Bluetooth API unavailable in this page. Enable Beacio for this website or open in Bluefy.\";\n showDevices();\n $(\"choose\").onclick=async()=>{try{const role=$(\"role\").value;const d=await navigator.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:[service]});for(const [r,x] of devices)if(r!==role&&x.id===d.id)throw Error(\"That device is already assigned to \"+labels[r]);if(!confirm(\"Assign \"+(d.name||\"this device\")+\" to \"+labels[role]+\"? Verify the physical sign first.\"))return;devices.set(role,d);showDevices();show(\"Selected \"+labels[role]+\".\");}catch(e){show(\"Device selection: \"+e.message);}};\n $(\"start\").onclick=async()=>{if(!$(\"parked\").checked||!devices.size||!(/^[a-f0-9]{32}$/.test(token.value.trim()))){show(\"Enter the pairing code, select a sign, and confirm parked.\");return;}token.value=token.value.trim();save();armed=true;showDevices();clearInterval(timer);timer=setInterval(poll,3000);await poll();};\n $(\"stop\").onclick=async()=>{armed=false;clearInterval(timer);for(const d of devices.values())try{if(d.gatt.connected)d.gatt.disconnect();}catch{}try{await api(\"stop\");}catch{}showDevices();show(\"Gateway stopped.\");};\n document.addEventListener(\"visibilitychange\",()=>{if(document.hidden&&armed)show(\"Gateway hidden; polling may pause.\");else if(armed)poll();});\n}else{\n $(\"create\").onclick=async()=>{if(busy)return;busy=true;$(\"send\").disabled=true;try{if(token.value)try{await api(\"close\");}catch{}client=random();token.value=random();render(await api(\"create\"));save();runControl();}catch(e){show(e.message);}finally{busy=false;}};\n $(\"copy\").onclick=async()=>{if(!token.value)return;try{await navigator.clipboard.writeText(token.value);show(\"Pairing code copied.\");}catch{token.select();show(\"Select and copy the code manually.\");}};\n $(\"send\").onclick=async()=>{if(busy)return;busy=true;$(\"send\").disabled=true;try{render(await api(\"submit\",{kind:\"gatt-diagnostic\",role:$(\"role\").value,id:random()}));}catch(e){show(e.message);}finally{busy=false;}};\n $(\"role\").onchange=()=>{$(\"send\").disabled=true;refresh();};\n $(\"close\").onclick=async()=>{if(busy)return;busy=true;try{await api(\"close\");forget();token.value=\"\";clearInterval(timer);$(\"send\").disabled=true;show(\"Pairing closed.\");}catch(e){show(e.message);}finally{busy=false;}};\n if(token.value){runControl();refresh();}\n document.addEventListener(\"visibilitychange\",()=>{if(!document.hidden)refresh();});\n}\n";
