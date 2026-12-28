// Generated from the physically accepted direct controller; no iframe or eval.
export function mountInlineLed(host){
 if(host.shadowRoot)return;
 const root=host.attachShadow({mode:'open'});
 root.innerHTML="<style>:host{background:#101114;color:#f4f4f5}button,input,select,textarea{background:#202228;color:#fff;border:1px solid #555;border-radius:8px}button:disabled{opacity:.5}:host{font:17px system-ui;max-width:600px;margin:24px auto;padding:16px}button{padding:12px;margin:6px}pre{white-space:pre-wrap;overflow-wrap:anywhere;height:38vh;overflow:auto;border:1px solid #ccc;padding:8px}section{border:1px solid #bbb;border-radius:12px;padding:14px}label{display:inline-block;margin:4px 0}input,select{font:inherit;max-width:100%;padding:6px}canvas{display:block;image-rendering:pixelated;background:#050505;max-width:100%;height:auto;border:1px solid #777}#preview{width:100%}#strip{width:auto}[hidden]{display:none!important}details{margin-top:12px}#profileNote{font-size:14px}:host{display:block;max-width:none;margin:0;padding:0}h1{font-size:20px}section{margin:8px 0}button{margin:3px;padding:10px}</style><h1>Big Red LED control · integration test</h1><p>Bluetooth runs on this device, not Cloudflare. Park before changing displays.</p><p id=\"bleCapability\" role=\"status\"></p><button id=\"connect\">Select and hold sign</button><button id=\"remember\">Remembered devices</button><button id=\"reconnect\">Reconnect selected</button><button id=\"disconnect\">Disconnect sign</button><button id=\"dim\">Enable screen dimming</button><button id=\"bright\">Disable screen dimming</button><div hidden><button id=\"auto\">Start gateway test (5 min)</button><button id=\"endauto\">Stop gateway and BLE</button></div><div id=\"saved\"></div><p id=\"connectionHelp\" role=\"status\"></p><button id=\"rescan\" hidden>Scan again to reconnect</button><section><strong>Identify connected sign</strong><p id=\"mapStatus\">Select a sign first.</p><label>Physical sign <select id=\"mapRole\"><option value=\"\">Choose physical sign</option><option value=\"Front\">Front · 16×96</option><option value=\"Large rear\">Large rear · 16×64</option><option value=\"Small rear\">Small rear · 16×32</option></select></label><button id=\"assignRole\">Remember selected sign</button><p>Only assign a sign after confirming its physical identity. If uncertain, power just that sign during discovery.</p></section><section><h2>Quick Controls</h2><label>Sign <select id=\"target\"><option value=\"Front\">Big Red Front · 16 × 96</option><option value=\"Large rear\">Big Red Rear · 16 × 64</option><option value=\"Small rear\" selected>Big Red Small Rear · 16 × 32</option></select></label><p id=\"profileNote\"></p><details id=\"artStudio\"><summary>Small rear · original graphic library</summary><p><label>Artwork <select id=\"art\"><option value=\"truck\">Big Red Christmas truck</option><option value=\"winter\">Cozy winter cabin</option><option value=\"music\">Music night</option><option value=\"tree\">Christmas tree and presents</option><option value=\"road\">Big Red on the road</option><option value=\"newyear\">Happy New Year · fireworks</option></select></label></p><p><label>Playback <select id=\"artPlayback\"><option value=\"still\">Static image (first test)</option><option value=\"anim\">Gentle animation</option></select></label> <label>Frame interval <select id=\"artDelay\"><option value=\"650\">650 ms</option><option value=\"900\">900 ms</option><option value=\"1200\">1200 ms</option><option value=\"1600\">1600 ms</option><option value=\"2200\">2200 ms</option></select></label></p><button id=\"artPreview\">Preview graphic</button><p>Original 32 × 16 pixel artwork. Preview and confirm below before sending. Animated artwork is experimental; use parked.</p></details><div><label>Rider first name <input id=\"quickName\" maxlength=\"32\" autocomplete=\"off\"></label><p><button id=\"quickUber\">Uber FOR</button><button id=\"quickLyft\">Lyft FOR</button><button id=\"quickRestore\">Normal front message</button> <button id=\"quickNewYearRear\">Rear · Happy New Year</button> <button id=\"quickNewYearArt\">Small rear · New Year animation</button></p><p id=\"quickHelp\" role=\"status\">Park before changing displays.</p></div><details><summary>Advanced message settings</summary><p><label>Message preset <select id=\"preset\"><option value=\"\">Custom message</option><option value=\"front\">Front · main message</option><option value=\"everyday\">Rear · everyday marketing</option><option value=\"holiday\">Rear · Christmas marketing</option><option value=\"newyear\">Rear · Happy New Year</option><option value=\"tour\">Rear · Christmas light tour in progress</option></select></label> <button id=\"loadPreset\">Load preset</button></p><label>Pickup preset <select id=\"pickup\"><option value=\"\">Custom message</option><option>Uber</option><option>Lyft</option></select></label><label id=\"riderField\" hidden>Rider’s first name <input id=\"rider\" maxlength=\"32\" autocomplete=\"off\"></label> <button id=\"restoreFront\">Load normal front message</button><label for=\"msg\">Message</label><textarea id=\"msg\" rows=\"5\" maxlength=\"1800\" style=\"display:block;width:95%;font:inherit\">BRC TEST</textarea><p style=\"font-size:14px\">Optional color tags: {red}, {green}, {white}, {blue}, {yellow}, {cyan}, {magenta}. Tags change the following text; they are not displayed. Preview before sending.</p><p><label>Letter height <select id=\"glyph\"><option value=\"16\">16 px · full height</option><option value=\"14\" selected>14 px · recommended</option><option value=\"12\">12 px</option><option value=\"10\">10 px</option><option value=\"8\">8 px</option></select></label> <label>Vertical alignment <select id=\"vertical\"><option value=\"middle\">Centered</option><option value=\"top\">Top</option><option value=\"bottom\">Bottom</option></select></label></p><p><label>Font <select id=\"font\"><option value=\"sans-serif\">Bold sans serif</option><option value=\"monospace\">Bold monospace</option></select></label> <label>Color <select id=\"color\"><option>white</option><option>red</option><option>green</option><option>blue</option><option>yellow</option><option>cyan</option><option>magenta</option></select></label></p><p><label>Mode <select id=\"mode\"><option value=\"6\">Picture</option><option value=\"2\">Scroll left</option><option value=\"1\">Static · fit to sign / pages</option><option value=\"3\">Scroll right</option><option value=\"4\">Scroll up</option><option value=\"5\">Scroll down</option></select></label> <button id=\"applyMode\">Apply mode only</button></p><p><label>Speed <select id=\"ledSpeed\"><option value=\"1\">Very Slow</option><option value=\"2\" selected>Slow</option><option value=\"3\">Medium</option><option value=\"4\">Fast</option><option value=\"5\">Very Fast</option></select></label> <label>Brightness <input id=\"ledBrightness\" type=\"range\" min=\"10\" max=\"100\" step=\"10\" value=\"70\"><output id=\"brightnessValue\">70%</output></label> <button id=\"applyDisplay\">Apply speed and brightness</button><small>Picture and animation timing changes require preview and resend.</small></p><label>BLE write size <select id=\"mtu\"><option>180</option><option>100</option><option>20</option></select></label><p><button id=\"prepare\">Preview message</button></p></details><p>Sign-sized preview</p><canvas id=\"preview\" aria-label=\"Simulated sign viewport\"></canvas><label id=\"offsetLabel\" hidden>Scroll preview position <input type=\"range\" id=\"offset\" min=\"0\" value=\"0\" max=\"0\"></label><details><summary>Full message strip</summary><canvas id=\"strip\" aria-label=\"Full encoded message\"></canvas></details><p id=\"plan\"></p><label><input type=\"checkbox\" id=\"confirm\"> I verified the selected sign and am ready to replace its current message.</label><p><button id=\"send\" disabled>Send to selected sign</button></p><p id=\"result\" role=\"status\">No upload attempted.</p></section><p id=\"status\"></p><pre id=\"log\"></pre>";
 const quick=root.getElementById('target').closest('section');const status=root.getElementById('connectionHelp');status.after(quick);
 
let device, socket, active=false, deadline=0, retry, busy=false, wanted=false, stage='idle', nextTry=0, verified=false;
const $=id=>root.getElementById(id), service='0000fff0-0000-1000-8000-00805f9b34fb', characteristic='0000fff1-0000-1000-8000-00805f9b34fb';
const names=Object.create(null);
try{const saved=JSON.parse(localStorage.getItem('brc-led-local-signs-v1')||'{}');for(const [id,name] of Object.entries(saved)){if(['Front','Large rear','Small rear'].includes(name))names[id.toUpperCase()]=name}}catch{}
let mapLastDevice=null;
function mappingStatus(){
 const known=device&&names[String(device.id).toUpperCase()];
 $('mapStatus').textContent=device?(known?'Remembered as '+known:'Unidentified device: '+(device.name||'unnamed')):'Select a sign first.';
 if(mapLastDevice!==device){$('mapRole').value=known||'';mapLastDevice=device}$('assignRole').disabled=!device||!verified||busy;
}
$('assignRole').onclick=()=>{
 const role=$('mapRole').value;if(!device||!verified||busy||!wanted||!['Front','Large rear','Small rear'].includes(role))return;
 if(!confirm('Assign the connected physical sign to '+role+'?'))return;
 const id=String(device.id).toUpperCase();for(const k of Object.keys(names))if(names[k]===role&&k!==id)delete names[k];names[id]=role;
 try{localStorage.setItem('brc-led-local-signs-v1',JSON.stringify(names))}catch(e){log('Sign mapping saved for this session only')}
 $('target').value=role;$('mode').value=role==='Front'?'6':'2';invalidate();profileNote();mappingStatus();$('connectionHelp').textContent='Connected and verified — '+role;update();
};
function capability(){
 const standalone=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 const ble=!!navigator.bluetooth&&typeof navigator.bluetooth.requestDevice==='function';
 $('bleCapability').textContent=(standalone?'Installed PWA':'Browser')+' · '+'integrated panel'+' · Bluetooth '+(ble?'available':'not exposed')+(window.isSecureContext?' · secure context':' · insecure context');
 $('connect').disabled=!ble;$('remember').disabled=!ble;
}
capability();
function label(d){return d?(names[String(d.id).toUpperCase()]||d.name||'Unknown')+' '+d.id:'None'}
function log(s){$('log').textContent=(new Date().toISOString()+' '+s+'\n'+$('log').textContent).slice(0,20000)}
function update(){mappingStatus();$('connect').disabled=busy||!!pendingGatt||choosing||!navigator.bluetooth?.requestDevice;$('rescan').disabled=busy||!!pendingGatt||choosing;$('reconnect').disabled=busy||!!pendingGatt||choosing;$('status').textContent='Gateway '+(active?'testing':'idle')+' | WS '+(socket?.readyState===1?'connected':'offline')+' | BLE '+(device?.gatt?.connected?(verified?'connected / FFF1 verified':'connected / verifying'):stage==='connecting'?'connecting':'offline')+' | '+label(device)}
function lost(e){$('confirm').checked=false;$('send').disabled=true;if(e.target!==device)return;verified=false;stage='offline';nextTry=Date.now()+5000;if(wanted)$('connectionHelp').textContent='Sign disconnected — reconnecting when available.';log('GATT disconnected; wanted='+wanted);update()}
function release(){$('confirm').checked=false;$('send').disabled=true;wanted=false;verified=false;++connectionEpoch;if(device){device.removeEventListener?.('gattserverdisconnected',lost);try{device.gatt.disconnect()}catch(e){log(String(e))}}stage='offline';update()}
let scanRequired=false, pendingGatt=null, connectionEpoch=0, choosing=false;
async function bounded(p,ms,phase){let timer;try{return await Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error(phase+" timed out")),ms))])}finally{clearTimeout(timer)}}
async function probe(){
 if(busy||pendingGatt||!device||!wanted||scanRequired)return;
 busy=true;const d=device,epoch=connectionEpoch;let phase='GATT connect';
 const current=()=>wanted&&d===device&&epoch===connectionEpoch;
 stage='connecting';$('connectionHelp').textContent='Connecting to '+label(d)+'…';update();
 try{
  if(!d.gatt)throw Error('No GATT interface');
  if(!d.gatt.connected){
   const p=Promise.resolve(d.gatt.connect());pendingGatt=p;
   p.then(()=>{if(pendingGatt===p)pendingGatt=null;if(!current())try{if(d.gatt.connected)d.gatt.disconnect()}catch{};update()},()=>{if(pendingGatt===p)pendingGatt=null;update()});
   await bounded(p,12000,phase);
  }
  if(!current())return;
  phase='FFF0 service';$('connectionHelp').textContent='Bluetooth connected; checking service…';update();
  const srv=await bounded(d.gatt.getPrimaryService(service),7000,phase);
  if(!current())return;
  phase='FFF1 characteristic';$('connectionHelp').textContent='Checking sign communication…';
  const c=await bounded(srv.getCharacteristic(characteristic),5000,phase);
  if(!current())return;
  if(!d.gatt.connected)throw Error('Sign disconnected during verification');
  verified=true;stage='verified';
  $('connectionHelp').textContent=names[String(d.id).toUpperCase()]?'Connected and verified — '+names[String(d.id).toUpperCase()]:'Connected and verified — choose its physical sign and tap Remember selected sign.';
  $('rescan').hidden=true;log('FFF1 verified; live='+d.gatt.connected+' read='+c.properties?.read+' writeWithoutResponse='+c.properties?.writeWithoutResponse);
 }catch(e){
  if(current()){verified=false;stage='offline';wanted=false;++connectionEpoch;scanRequired=true;
  $('connectionHelp').textContent='Connection failed at '+phase+': '+(e?.message||String(e))+(pendingGatt?' — wait for the pending connection to settle or reload Bluefy.':' — scan again.');$('rescan').hidden=false;
  log('Probe failed at '+phase+': '+String(e));try{if(d.gatt.connected)d.gatt.disconnect()}catch{}}
 }finally{busy=false;nextTry=Date.now()+10000;update()}
}
async function choose(d,fresh=false){if(busy||pendingGatt)return;if(device&&verified&&device.gatt.connected&&String(device.id).toUpperCase()===String(d.id).toUpperCase()){log('Reusing verified connection');return}scanRequired=false;$('rescan').hidden=true;$('connectionHelp').textContent=fresh?'Connecting from fresh scan':'Connecting remembered device';$('confirm').checked=false;$('send').disabled=true;if(device!==d)release();else device.removeEventListener?.('gattserverdisconnected',lost);device=d;const profile=names[String(d.id).toUpperCase()];if(profile){$('target').value=profile;$('mode').value=profile==='Front'?'6':'2';invalidate();profileNote()}device.addEventListener?.('gattserverdisconnected',lost);wanted=true;log('Selected '+label(d));await probe()}
$('connect').onclick=async()=>{if(busy||pendingGatt||choosing)return;choosing=true;try{const d=await navigator.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:[service]});await choose(d,true)}catch(e){$('connectionHelp').textContent='Sign selection failed: '+(e?.message||String(e));log(String(e))}finally{choosing=false;update()}};
$('remember').onclick=async()=>{try{let ds=await navigator.bluetooth.getDevices();$('saved').replaceChildren();for(let d of ds){if(!names[String(d.id).toUpperCase()]&&!String(d.name).startsWith('CoolLED'))continue;let b=document.createElement('button');b.textContent=label(d);b.onclick=()=>choose(d);$('saved').append(b)}log('Remembered devices: '+ds.length)}catch(e){log(String(e))}};
$('rescan').onclick=$('connect').onclick;$('reconnect').onclick=()=>{if(scanRequired||!device){$('connect').onclick();return}device.removeEventListener?.('gattserverdisconnected',lost);device.addEventListener?.('gattserverdisconnected',lost);wanted=true;probe()};$('disconnect').onclick=release;
async function dim(v){if(typeof navigator.bluetooth?.setScreenDimEnabled!=='function'){log('Dimming API unavailable');return}try{await navigator.bluetooth.setScreenDimEnabled(v);log('Dimming '+v)}catch(e){log(String(e))}}
$('dim').onclick=()=>dim(true);$('bright').onclick=()=>dim(false);
function ws(){if(!active||Date.now()>deadline||socket?.readyState===0||socket?.readyState===1)return;const s=new WebSocket(location.origin.replace('https:','wss:')+'/ws');socket=s;s.onopen=()=>{log('WS open');update()};s.onmessage=e=>{let m=JSON.parse(e.data);log('WS '+m.seq+' delay='+(Date.now()-m.sent)+'ms visibility='+document.visibilityState+' BLE='+!!device?.gatt?.connected);s.send(JSON.stringify({seq:m.seq}))};s.onclose=e=>{if(socket!==s)return;log('WS closed '+e.code);update();if(active)retry=setTimeout(ws,3000)};s.onerror=()=>log('WS error')}
function stop(){active=false;clearTimeout(retry);const s=socket;socket=null;s?.close();release();update()}
$('auto').onclick=()=>{if(!device){log('Select a sign first');return}active=true;wanted=true;deadline=Date.now()+300000;ws();probe();update()};$('endauto').onclick=stop;
document.addEventListener('visibilitychange',()=>{log('Visibility '+document.visibilityState+' BLE='+!!device?.gatt?.connected);if(document.visibilityState==='visible'){ws();if(wanted&&!device?.gatt?.connected)probe()}});
navigator.bluetooth?.addEventListener?.('backgroundstatechanged',()=>log('Bluefy native background event'));
setInterval(()=>{if(active&&Date.now()>deadline){stop();return}if(wanted&&!busy&&Date.now()>=nextTry&&(!device?.gatt?.connected||!verified)&&document.visibilityState==='visible')probe();update()},1000);
log('Bluetooth available: '+!!navigator.bluetooth+' | Bluefy dim API: '+(typeof navigator.bluetooth?.setScreenDimEnabled==='function'));update();


function packet(bytes){
  const edge=[1], data=[bytes.length>>>8,bytes.length&255,...bytes];
  for(const n of data){if(n>=1&&n<=3)edge.push(2,n+4);else edge.push(n)}
  edge.push(3);return Uint8Array.from(edge)
}
function encodeText(count,pixels){
  if(!Number.isInteger(count)||count<1||count>255||pixels.length+107>65535)throw Error("Message size outside supported range");
  const data=new Uint8Array(107+pixels.length), view=new DataView(data.buffer);
  data[24]=count;data.fill(48,25,25+Math.min(count,80));view.setUint16(105,pixels.length);data.set(pixels,107);
  const frames=[];
  for(let offset=0;offset<data.length;offset+=128){
    const part=data.subarray(offset,offset+128), body=new Uint8Array(part.length+8), v=new DataView(body.buffer);
    body[0]=2;v.setUint16(2,data.length);v.setUint16(4,offset/128);body[6]=part.length;body.set(part,7);
    let parity=0;for(let j=1;j<body.length-1;j++)parity^=body[j];body[body.length-1]=parity;
    frames.push(packet(body))
  }
  return frames
}
function packPixels(rgba,w,h){
  const stride=h/8, length=w*stride, out=new Uint8Array(length*3);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const index=x*stride+(y>>>3), mask=128>>>(y%8), p=4*(y*w+x);
    for(let ch=0;ch<3;ch++)if(rgba[p+ch]>=128)out[ch*length+index]|=mask;
  }return out
}
function selfTest(){
  const check=(condition,why)=>{if(!condition)throw Error("Encoder self-test: "+why)};
  const decode=f=>{check(f[0]===1&&f[f.length-1]===3,"frame bounds");const d=[];for(let i=1;i<f.length-1;i++){if(f[i]===2){const e=f[++i];check(e>=5&&e<=7,"escape");d.push(e-4)}else{check(f[i]!==1&&f[i]!==3,"unescaped marker");d.push(f[i])}}check(d[0]*256+d[1]===d.length-2,"length");return d.slice(2)};
  check(Array.from(packet([6,2])).join(",")==="1,0,2,6,6,2,6,3","mode packet");
  const p=new Uint8Array(260);for(let i=0;i<p.length;i++)p[i]=i%256;
  const frames=encodeText(5,p), all=[];
  frames.forEach((f,i)=>{const d=decode(f);check(d[0]===2&&d[1]===0,"command");check(d[2]*256+d[3]===367&&d[4]*256+d[5]===i,"block index");check(d[6]===d.length-8,"block size");check(d.slice(1).reduce((a,b)=>a^b,0)===0,"checksum");all.push(...d.slice(7,-1))});
  check(all[24]===5&&all.slice(25,30).every(n=>n===48)&&all[105]===1&&all[106]===4&&all.slice(107).every((n,i)=>n===p[i]),"payload");
  const rgba=new Uint8Array(2*8*4);rgba[0]=255;rgba[(7*2+1)*4+2]=255;check(Array.from(packPixels(rgba,2,8)).join(",")==="128,0,0,0,0,1","pixel layout");
  return true
}
let prepared=null, uploadRunning=false;
const delay=ms=>new Promise(r=>setTimeout(r,ms));

const profiles={'Front':{w:96,h:16},'Large rear':{w:64,h:16},'Small rear':{w:32,h:16}};
const palette={white:[255,255,255],red:[255,0,0],green:[0,255,0],blue:[0,0,255],yellow:[255,255,0],cyan:[0,255,255],magenta:[255,0,255]};
const displayPrefsKey='brc-led-display-prefs-v1';let displayPrefs={};try{displayPrefs=JSON.parse(localStorage.getItem(displayPrefsKey)||'{}')||{}}catch{};function loadDisplayPrefs(){const p=displayPrefs[$('target').value]||{};$('ledSpeed').value=String([1,2,3,4,5].includes(p.speed)?p.speed:2);$('ledBrightness').value=String(Number.isInteger(p.brightness)&&p.brightness>=10&&p.brightness<=100?p.brightness:70);$('brightnessValue').textContent=$('ledBrightness').value+'%';$('artDelay').value=String([2200,1600,1200,900,650][Number($('ledSpeed').value)-1])}function saveDisplayPrefs(){displayPrefs[$('target').value]={speed:Number($('ledSpeed').value),brightness:Number($('ledBrightness').value)};try{localStorage.setItem(displayPrefsKey,JSON.stringify(displayPrefs))}catch{}}
const settings=()=>JSON.stringify(['ledSpeed','pickup','rider','target','msg','glyph','vertical','font','color','mode','mtu','art','artPlayback','artDelay'].map(id=>$(id).value));
let lastDisplayRole;function profileNote(){if(lastDisplayRole!==$('target').value){lastDisplayRole=$('target').value;loadDisplayPrefs()}const p=profiles[$('target').value];$('profileNote').textContent=p.w+' columns × '+p.h+' rows'+($('target').value==='Small rear'?' · primarily graphics and animation; text testing available.':' · message display.')}
function invalidate(){prepared=null;$('send').disabled=true;$('confirm').checked=false;$('plan').textContent='Preview again after changing a setting.';$('offsetLabel').hidden=true}
for(const id of ['target','msg','glyph','vertical','font','color','mode','mtu','art','artPlayback','artDelay'])$(id).addEventListener('input',()=>{invalidate();profileNote()});
function makeCanvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function inkBounds(a,w,h,channel=3){let l=w,r=-1,t=h,b=-1;for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(a[(y*w+x)*4+channel]>=128){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}return r<l?null:{l,r,t,b,w:r-l+1,h:b-t+1}}

const builtInPresets={"newyear":"{yellow}HAPPY {white}NEW YEAR! {cyan}2027 {white}• {yellow}NEW YEAR'S EVE {white}• GAME DAYS • {cyan}WATCH {yellow}PARTIES {white}• CONCERTS • {red}NIGHT {yellow}OUT {white}• DINNER • {cyan}AIRPORT {white}• {yellow}NEED {white}A {red}RIDE? {white}TEXT \"{red}RED{white}\" TO {red}405{white}-{red}378{white}-{red}4024 {white}– {red}BIG RED {white}CONNECT", "everyday":"{green}GAME DAYS {white}• {blue}WATCH PARTIES {white}• CONCERTS • {yellow}NIGHT OUT {white}• {cyan}DINNER {white}• {red}AIRPORT {white}• NEED A RIDE? TEXT \"{red}RED{white}\" TO {green}405{white}-{green}378{white}-{green}4024 {white}– {red}BIG RED {white}CONNECT","holiday":"{white}🎅 {red}MERRY {green}CHRISTMAS! {white}🎄 • {red}CHRISTMAS {green}LIGHT TOURS {white}• GAME DAYS • {red}WATCH {green}PARTIES {white}• CONCERTS • {red}NIGHT {green}OUT {white}• DINNER • {red}AIRPORT {white}• {green}NEED {white}A {red}RIDE? {green}TEXT {white}\"RED\" {green}TO {red}405{white}-{green}378{white}-{red}4024 {white}– {green}BIG {red}RED {white}CONNECT","tour":"{white}🎅 {red}MERRY {green}CHRISTMAS! {white}🎄 • GAME {red}DAYS {white}• {green}WATCH {white}PARTIES • {red}CONCERTS {white}• {green}NIGHT {white}OUT • {red}DINNER {white}• {green}AIRPORT {white}• NEED {red}A {green}RIDE? {white}TEXT \"{red}RED{white}\" {green}TO {white}405-{red}378{white}-{green}4024 {white}– BIG {red}RED {green}CONNECT {white}– CHRISTMAS {red}LIGHT {green}TOUR {white}IN {red}PROGRESS","front":"{white}| {red}BIG RED {white}|    | CONNECT |   {green}MSG {white}“{red}RED{white}” {yellow}405{white}-{yellow}378{white}-{yellow}4024"};
function pickupName(value){const name=value.trim().replace(/\s+/g,' ');return /^[\p{L}\p{M}][\p{L}\p{M} ’'-]{0,31}$/u.test(name)?name.toUpperCase():''}
$('pickup').onchange=()=>{const selected=!!$('pickup').value;$('riderField').hidden=!selected;if(selected){$('target').value='Front';$('mode').value='4';$('rider').focus()}invalidate();profileNote()};
$('rider').oninput=invalidate;
$('restoreFront').onclick=()=>{$('preset').value='front';$('loadPreset').onclick()};
$('target').addEventListener('change',()=>{if(!$('pickup').value){$('mode').value=$('target').value==='Front'?'6':'2';invalidate()}});
function parseMessage(input,color){
 let current=color, pos=0, segments=[];const re=/\{(red|green|white|blue|yellow|cyan|magenta)\}/gi;let m;
 while((m=re.exec(input))){if(m.index>pos)segments.push({text:input.slice(pos,m.index),color:current});current=m[1].toLowerCase();pos=re.lastIndex}
 if(pos<input.length)segments.push({text:input.slice(pos),color:current});
 const plain=segments.map(s=>s.text).join('');const count=Array.from(plain.replace(/\uFE0F/g,'')).length;
 if(!plain.trim()||count>255||/[{}]/.test(plain))throw Error('Use 1–255 visible characters and supported color tags.');
 return {segments,plain,count};
}
$('loadPreset').onclick=()=>{
 const value=$('preset').value;if(!builtInPresets[value])return;
 $('target').value=value==='front'?'Front':'Large rear';$('msg').value=builtInPresets[value];$('glyph').value='14';$('vertical').value='middle';$('mode').value=value==='front'?'6':'2';$('pickup').value='';$('rider').value='';$('riderField').hidden=true;$('color').value='white';invalidate();profileNote();$('prepare').click();
};

function renderText(message,profile,options){
  // Render at a high resolution, measure actual visible ink, then scale to target LED rows.
  const probe=makeCanvas(1,1).getContext('2d'), font='bold 64px '+options.font;
  probe.font=font;const segments=options.segments||[{text:message,color:options.color}];const sw=Math.ceil(segments.reduce((sum,s)=>sum+probe.measureText(s.text).width,0))+32;
  const source=makeCanvas(sw,112), cx=source.getContext('2d');cx.font=font;cx.textBaseline='alphabetic';let x=16;for(const s of segments){const rgb=Array.isArray(s.color)?s.color:palette[s.color];cx.fillStyle='rgb('+rgb.join(',')+')';cx.fillText(s.text,x,80);x+=cx.measureText(s.text).width}
  const bounds=inkBounds(cx.getImageData(0,0,sw,112).data,sw,112);
  if(!bounds)throw Error('No visible characters.');
  let height=Math.min(profile.h,options.height), width=Math.max(1,Math.round(bounds.w*height/bounds.h));
  if([1,4,5].includes(options.mode)&&width>profile.w-2){height=Math.max(1,Math.floor(height*(profile.w-2)/width));width=Math.min(profile.w-2,Math.max(1,Math.round(bounds.w*height/bounds.h)))}
  if(width>3400)throw Error('Shorten the message.');
  const scaled=makeCanvas(width,height), sx=scaled.getContext('2d');sx.imageSmoothingEnabled=true;sx.imageSmoothingQuality='high';sx.drawImage(source,bounds.l,bounds.t,bounds.w,bounds.h,0,0,width,height);
  const mask=sx.getImageData(0,0,width,height).data, ink=inkBounds(mask,width,height);
  if(!ink)throw Error('Text is too small to display.');
  // Re-center actual lit pixels, not the font baseline; preserve character proportions.
  const w=[1,4,5].includes(options.mode)?profile.w:width+2, h=profile.h, output=makeCanvas(w,h), ctx=output.getContext('2d'), img=ctx.createImageData(w,h);
  const left=[1,4,5].includes(options.mode)?Math.floor((w-ink.w)/2):1;
  const top=options.vertical==='top'?0:options.vertical==='bottom'?h-ink.h:Math.floor((h-ink.h)/2);
  for(let i=3;i<img.data.length;i+=4)img.data[i]=255;
  for(let y=0;y<ink.h;y++)for(let x=0;x<ink.w;x++)if(mask[((y+ink.t)*width+x+ink.l)*4+3]>=128){
    const p=((top+y)*w+left+x)*4;
    const q=((y+ink.t)*width+x+ink.l)*4;for(let k=0;k<3;k++)img.data[p+k]=mask[q+k]>=128?255:0;
  }
  ctx.putImageData(img,0,0);
  return {canvas:output,rgba:img.data,w,h,inkH:ink.h,inkW:ink.w,top}
}

// Front fixed-width modes use sign-sized graphic pages instead of one squeezed strip.
function frontTextPages(message,profile,options){
 const parsed=parseMessage(message,$('color').value);
 const glyphs=parsed.segments.flatMap(seg=>Array.from(seg.text,ch=>({ch,color:seg.color})));
 const segmentsOf=chars=>{const out=[];for(const g of chars){const tail=out[out.length-1];if(tail&&tail.color===g.color)tail.text+=g.ch;else out.push({text:g.ch,color:g.color})}return out};
 const render=(chars,mode)=>renderText(chars.map(g=>g.ch).join(''),profile,{...options,segments:segmentsOf(chars),mode});
 const fits=chars=>render(chars,2).inkW<=profile.w-2;
 const words=[];let word=[];
 for(const g of glyphs){if(/\s/u.test(g.ch)){if(word.length){words.push(word);word=[]}}else word.push(g)}
 if(word.length)words.push(word);
 const pages=[];let current=[];
 const flush=()=>{if(current.length){pages.push(render(current,1).canvas);current=[]}};
 for(const w of words){
   const joined=current.length?[...current,{ch:' ',color:current[current.length-1].color},...w]:w;
   if(fits(joined)){current=joined;continue}
   flush();
   if(fits(w)){current=w;continue}
   for(const g of w){const next=[...current,g];if(current.length&&!fits(next))flush();current.push(g)}
 }
 flush();return pages;
}
function prepareFrontFixed(message,profile,mode,platform){
 const rider=pickupName($('rider').value);
 if(platform&&!rider)throw Error('Enter a rider name first.');
 const opts={font:$('font').value,height:Number($('glyph').value),vertical:$('vertical').value};
 const initial=platform?['{white}'+platform.toUpperCase()+' FOR','{red}'+rider]:
   message===builtInPresets.front?['{red}BIG RED','{white}CONNECT','{green}MSG {red}RED','{yellow}405-378-4024']:[message];
 const images=initial.flatMap(page=>{
   if(!platform&&message===builtInPresets.front&&page==='{yellow}405-378-4024'){
     const p=parseMessage(page,$('color').value);
     return [renderText(p.plain,profile,{...opts,segments:p.segments,mode:1}).canvas];
   }
   return frontTextPages(page,profile,opts);
 });
 if(!images.length)throw Error('No visible text.');
 let canvases=images;
 if(mode!==1){
   const step=mode===4?-profile.h/2:profile.h/2;
   const frame=(image,next)=>{const c=makeCanvas(profile.w,profile.h),ctx=c.getContext('2d');ctx.fillStyle='black';ctx.fillRect(0,0,profile.w,profile.h);if(image)ctx.drawImage(image,0,step);if(next)ctx.drawImage(next,0,step-Math.sign(step)*profile.h);return c};
   if(images.length===1){const blank=makeCanvas(profile.w,profile.h);canvases=[images[0],images[0],frame(images[0],null),blank,frame(null,images[0])]}
   else canvases=images.flatMap((image,i)=>[image,image,frame(image,images[(i+1)%images.length])]);
 }
 if(canvases.length>32)throw Error('Too many readable pages for this mode. Shorten the front message or use Scroll Left/Right.');
 const interval=[2200,1600,1200,900,650][Number($('ledSpeed').value)-1], frames=encodeArt(canvases,interval,canvases.length>1);
 prepared={signature:settings(),target:'Front',frames,kind:canvases.length>1?'animation':'image',canvases,interval,mtu:Number($('mtu').value)};
 artClock=Date.now();const strip=$('strip');strip.width=profile.w;strip.height=profile.h;strip.getContext('2d').drawImage(images[0],0,0);
 $('offsetLabel').hidden=true;$('offset').value='0';viewport();
 $('plan').textContent=images.length+' readable '+(images.length===1?'page':'pages')+' · '+profile.w+' × '+profile.h+' · '+(mode===1?'stationary text'+(images.length>1?' (pages alternate)':''):mode===4?'scroll up':'scroll down');
 $('confirm').checked=false;$('send').disabled=false;
}

function artFrame(theme,step){
 const c=makeCanvas(32,16),x=c.getContext('2d');
 const C={k:'#000000',r:'#ff0000',g:'#00ff00',b:'#0000ff',w:'#ffffff',y:'#ffff00',m:'#ff00ff',c:'#00ffff'};
 const rect=(a,b,w,h,color)=>{x.fillStyle=C[color];x.fillRect(a,b,w,h)};
 const pixel=(a,b,color)=>rect(a,b,1,1,color);
 const row=(a,b,letters)=>Array.from(letters).forEach((color,i)=>{if(color!=='.')pixel(a+i,b,color)});
 const snow=()=>{for(const [i,[a,b]] of [[2,1],[7,4],[16,2],[25,1],[30,5],[4,9],[28,11]].entries())pixel(a,(b+Math.floor((step+i%2)/2))%13,'w')};
 const tree=(a,b)=>{pixel(a+3,b,'y');row(a,b+1,'...g...');row(a,b+2,'..ggg..');row(a,b+3,'.ggggg.');row(a,b+4,'..ggg..');row(a,b+5,'.ggggg.');row(a,b+6,'ggggggg');rect(a+3,b+7,1,2,'y');for(const [i,[px,py]] of [[2,3],[4,5],[1,6],[5,6]].entries())pixel(a+px,b+py,['r','y','c'][(i+Math.floor(step/2))%3])};
 const present=(a,b,col,ribbon)=>{rect(a,b+1,5,4,col);rect(a+2,b,1,5,ribbon);rect(a,b+2,5,1,ribbon);pixel(a+1,b,ribbon);pixel(a+3,b,ribbon)};
 const wheels=()=>{for(const a of [8,23]){rect(a-2,11,5,3,'k');rect(a-1,10,3,1,'k');rect(a-1,14,3,1,'k');pixel(a-2,12,'w');pixel(a+2,12,'w');pixel(a,12,'c');pixel(a,13,'c')}};
 rect(0,0,32,16,'k');
 if(theme==='truck'||theme==='road'){
  if(theme==='truck'){snow();tree(4,1);present(12,5,'g','y')}else{pixel(3,2,'w');pixel(26,3,'w');rect(0,5,32,1,'c')}
  rect(3,8,25,4,'r');rect(16,5,9,4,'r');rect(17,6,4,2,'c');rect(22,6,2,2,'w');rect(26,9,4,3,'r');rect(29,9,1,1,'y');rect(2,9,1,1,'r');rect(3,11,27,1,'w');rect(15,8,1,2,'k');wheels();
  if(theme==='truck'){for(let i=0;i<6;i++)pixel(4+i*2,8,['y','g','w'][(i+Math.floor(step/2))%3]);rect(0,15,32,1,'w')}
  else{for(let a=-4;a<32;a+=8)rect(a+(step*2)%8,15,4,1,'y')}
 }else if(theme==='winter'){
  snow();for(let y=0;y<5;y++)rect(15-y,3+y,3+2*y,1,'r');rect(10,8,13,6,'w');rect(12,9,3,3,'y');rect(18,9,3,3,'y');rect(16,10,2,4,'r');rect(0,14,32,2,'w');rect(20,3,2,3,'r');pixel(21+(step%2),1+step%3,'w');tree(1,5);tree(25,5)
 }else if(theme==='tree'){
  snow();pixel(15,0,'y');rect(14,1,3,1,'y');for(const [y,w] of [[2,1],[3,3],[4,5],[5,7],[6,5],[7,7],[8,9],[9,11],[10,9],[11,11],[12,13]])rect(15-Math.floor(w/2),y,w,1,'g');rect(14,13,3,2,'y');for(const [i,[px,py]] of [[14,4],[16,5],[13,7],[17,8],[11,9],[18,11],[14,12]].entries())pixel(px,py,['r','c','y'][(i+Math.floor(step/2))%3]);present(2,10,'r','y');present(25,10,'m','c');rect(0,15,32,1,'w')
 }else if(theme==='newyear'){
  // Original 3 × 5 lettering, kept steady while small gold and cyan sparkles change.
  const letters={H:['101','101','111','101','101'],A:['010','101','111','101','101'],P:['110','101','110','100','100'],Y:['101','101','010','010','010'],N:['101','111','111','111','101'],E:['111','100','110','100','111'],W:['101','101','101','111','101'],R:['110','101','110','101','101']};
  const word=(message,a,b,col)=>{for(const ch of message){if(ch!==' ')letters[ch].forEach((line,j)=>Array.from(line).forEach((v,i)=>{if(v==='1')pixel(a+i,b+j,col)}));a+=4}};
  word('HAPPY',6,1,'y');word('NEW YEAR',1,9,'w');
  const sparkle=(a,b,phase,col)=>{pixel(a,b,col);const radius=phase%3===0?1:2;for(const [dx,dy] of [[0,-radius],[0,radius],[-radius,0],[radius,0]])pixel(a+dx,b+dy,col);if(phase%3===2)for(const [dx,dy] of [[-1,-1],[1,-1],[-1,1],[1,1]])pixel(a+dx,b+dy,col)};
  sparkle(2,3,step,step<3?'y':'c');sparkle(29,3,step+1,step<3?'c':'y');
  for(let i=0;i<5;i++)pixel(4+i*6,7,['y','c','m'][(i+step)%3]);
 }else if(theme==='music'){
  // A pair of headphones and a gently moving color equalizer, not vehicle signal lights.
  for(let r=0;r<2;r++){rect(5+r,3+r,10-2*r,1,'m');rect(3+r,5,2,6,'m');rect(15-r,5,2,6,'m')}
  rect(4,9,4,5,'c');rect(12,9,4,5,'c');rect(5,10,2,3,'w');rect(13,10,2,3,'w');
  const levels=[[3,6,9,5,3],[4,8,6,8,4],[6,5,8,4,6],[4,7,5,9,4],[3,6,9,5,3],[4,7,7,6,4]][step%6];
  levels.forEach((h,i)=>{for(let j=0;j<h;j++)rect(19+i*2,13-j,1,1,j<3?'g':j<6?'c':'m')});
  rect(19,15,10,1,'w')
 }
 return c
}
function encodeArt(canvases,interval,animate){
 const {width,height}=canvases[0];
 const packed=canvases.map(c=>packPixels(c.getContext('2d').getImageData(0,0,width,height).data,width,height));
 const len=packed[0].length, plane=len/3;
 if(!animate){const data=new Uint8Array(26+len);new DataView(data.buffer).setUint16(24,len);data.set(packed[0],26);return graphicPackets(3,data)}
 if(canvases.length<2||canvases.length>32||![650,900,1200,1600,2200].includes(interval))throw Error('Unsupported animation settings');
 const data=new Uint8Array(27+len*packed.length);data[24]=packed.length;new DataView(data.buffer).setUint16(25,interval);
 for(let ch=0;ch<3;ch++)for(let i=0;i<packed.length;i++)data.set(packed[i].subarray(ch*plane,(ch+1)*plane),27+(ch*packed.length+i)*plane);
 return graphicPackets(4,data)
}
function graphicPackets(command,data){
 const frames=[];for(let offset=0;offset<data.length;offset+=128){
 const n=Math.min(128,data.length-offset), body=new Uint8Array(n+8), view=new DataView(body.buffer);
 body[0]=command;view.setUint16(2,data.length);view.setUint16(4,offset/128);body[6]=n;body.set(data.subarray(offset,offset+n),7);
 for(let i=1;i<body.length-1;i++)body[body.length-1]^=body[i];frames.push(packet(body))
 }return frames
}
let artClock=0;
$('artPreview').onclick=()=>{
 try{
  selfTest();$('target').value='Small rear';invalidate();profileNote();
  const animate=$('artPlayback').value==='anim', interval=Number($('artDelay').value), canvases=Array.from({length:animate?6:1},(_,i)=>artFrame($('art').value,i));
  const frames=encodeArt(canvases,interval,animate);
  prepared={signature:settings(),target:'Small rear',frames,mode:null,kind:animate?'animation':'image',canvases,interval,mtu:Number($('mtu').value)};
  artClock=Date.now();const s=$('strip');s.width=32;s.height=16;s.getContext('2d').drawImage(canvases[0],0,0);$('offset').value='0';$('offsetLabel').hidden=true;viewport();
  $('plan').textContent='Original '+(animate?'6-frame animation':'static image')+' · 32 × 16 pixels · '+frames.length+' data frames. Experimental graphic upload.';
  $('send').disabled=false;
 }catch(e){invalidate();$('plan').textContent=String(e)}
};
setInterval(()=>{if(prepared?.kind==='animation'&&document.visibilityState==='visible')viewport()},150);

function viewport(){if(!prepared)return;const v=$('preview'), p=profiles[prepared.target], s=$('strip');v.width=p.w;v.height=p.h;v.style.width=Math.min(p.w*6,550)+'px';const cx=v.getContext('2d');cx.fillStyle='black';cx.fillRect(0,0,v.width,v.height);cx.imageSmoothingEnabled=false;if(prepared.kind){const f=Math.floor((Date.now()-artClock)/prepared.interval)%prepared.canvases.length;cx.drawImage(prepared.canvases[f],0,0)}else cx.drawImage(s,-Number($('offset').value),0)}
$('offset').addEventListener('input',viewport);
$('prepare').onclick=()=>{
 try{
  selfTest();const message=$('msg').value.trim(), target=$('target').value, profile=profiles[target],mode=Number($('mode').value);
  const platform=$('pickup').value;
  if(target==='Front'&&[1,4,5].includes(mode)){prepareFrontFixed(message,profile,mode,platform);return;}
  if(platform||mode===6){
    const rider=pickupName($('rider').value);
    if(platform&&(!rider||target!=='Front'||![4,5,6].includes(mode)))throw Error('Choose Front, enter a rider name and select Scroll Up, Scroll Down or Picture.');
    const pages=platform?['{white}'+platform.toUpperCase()+' FOR','{red}'+rider]:
      message===builtInPresets.front?['{red}BIG RED','{white}CONNECT','{green}MSG {red}RED','{yellow}405-378-4024']:[message];
    const images=pages.map(page=>{
      const parsed=parseMessage(page,$('color').value);
      return renderText(parsed.plain,profile,{segments:parsed.segments,font:$('font').value,height:profile.h,vertical:'middle',mode:1}).canvas;
    });
    const canvases=images.flatMap((image,index)=>{
      if(mode===6){const reveal=[0.25,0.5,0.75].map(f=>{const c=makeCanvas(profile.w,profile.h),ctx=c.getContext('2d'),w=Math.max(2,Math.round(profile.w*f)),x=Math.floor((profile.w-w)/2);ctx.fillStyle='black';ctx.fillRect(0,0,profile.w,profile.h);ctx.drawImage(image,x,0,w,profile.h,x,0,w,profile.h);return c});return [...reveal,image,image]}if(!platform)return images.length>1?[image,image]:[image];
      const next=images[(index+1)%images.length], step=mode===4?-profile.h/2:profile.h/2;
      const transition=makeCanvas(profile.w,profile.h), ctx=transition.getContext('2d');
      ctx.drawImage(image,0,step);ctx.drawImage(next,0,step-Math.sign(step)*profile.h);
      return [image,image,transition];
    });
    const interval=[2200,1600,1200,900,650][Number($('ledSpeed').value)-1], frames=encodeArt(canvases,interval,canvases.length>1);
    prepared={signature:settings(),target,frames,kind:canvases.length>1?'animation':'image',canvases,interval,mtu:Number($('mtu').value)};
    artClock=Date.now();const strip=$('strip');strip.width=profile.w;strip.height=profile.h;
    strip.getContext('2d').drawImage(images[0],0,0);$('offsetLabel').hidden=true;$('offset').value='0';viewport();
    $('plan').textContent=images.length+' centered picture'+(images.length===1?'':'s')+' · '+profile.w+' × '+profile.h;
    $('confirm').checked=false;$('send').disabled=false;return;
  }
  const parsed=parseMessage(message,$('color').value);
  const r=renderText(parsed.plain,profile,{segments:parsed.segments,font:$('font').value,height:Number($('glyph').value),vertical:$('vertical').value,color:palette[$('color').value],mode});
  const s=$('strip');s.width=r.w;s.height=r.h;s.style.width=Math.min(r.w*5,550)+'px';s.getContext('2d').drawImage(r.canvas,0,0);
  const frames=encodeText(parsed.count,packPixels(r.rgba,r.w,r.h));
  prepared={signature:settings(),target,frames,mode,mtu:Number($('mtu').value)};
  $('offset').max=String(Math.max(0,r.w-profile.w));$('offset').value='0';$('offsetLabel').hidden=r.w<=profile.w;viewport();
  $('plan').textContent='Actual lit lettering: '+r.inkH+' rows · '+r.w+' × '+r.h+' encoded pixels · '+frames.length+' frames · '+parsed.count+' visible characters'+(mode===1&&r.inkH<Number($('glyph').value)?' · reduced to fit static display.':'.');
  $('confirm').checked=false;$('send').disabled=false;
 }catch(e){invalidate();$('plan').textContent=String(e)}
};
profileNote();
function quickPrepare(platform){if(busy||uploadRunning)return;if(!verified||!device?.gatt?.connected){$('quickHelp').textContent='Connect and verify the sign first. Check connection status above.';return}if(!names[String(device.id).toUpperCase()]){$('quickHelp').textContent='Sign connected. Choose Front under Identify connected sign and tap Remember selected sign.';return}if(names[String(device.id).toUpperCase()]!=='Front'){$('quickHelp').textContent='The connected sign is not the front sign. Select the front sign first.';return}if(platform&&!pickupName($('quickName').value)){$('quickHelp').textContent='Enter the rider first name.';return}if(platform){$('target').value='Front';$('pickup').value=platform;$('pickup').onchange();$('rider').value=$('quickName').value;$('prepare').onclick()}else{$('restoreFront').onclick()}$('quickHelp').textContent=prepared?'Ready — confirm and send below.':'Unable to prepare message.';if(prepared)$('quickName').value=''};$('quickUber').onclick=()=>quickPrepare('Uber');$('quickLyft').onclick=()=>quickPrepare('Lyft');$('quickRestore').onclick=()=>quickPrepare('');
function quickSeasonal(role,prepare){
 if(busy||uploadRunning){$('quickHelp').textContent='Wait for the current operation to finish.';return}
 if(!verified||!device?.gatt?.connected){$('quickHelp').textContent='Connect and verify the '+role.toLowerCase()+' sign first.';return}
 const mapped=names[String(device.id).toUpperCase()];
 if(!mapped){$('quickHelp').textContent='Sign connected. Identify and remember its physical role first.';return}
 if(mapped!==role){$('quickHelp').textContent='Select the '+role.toLowerCase()+' sign first; '+mapped+' is currently connected.';return}
 prepare();$('quickHelp').textContent=prepared?'Ready — confirm and send below.':'Unable to prepare message. Check the preview.';
}
$('quickNewYearRear').onclick=()=>quickSeasonal('Large rear',()=>{$('preset').value='newyear';$('loadPreset').onclick()});
$('quickNewYearArt').onclick=()=>quickSeasonal('Small rear',()=>{$('art').value='newyear';$('artPlayback').value='anim';$('artDelay').value='1200';$('artPreview').onclick()});
$('send').onclick=async()=>{
 if(uploadRunning||busy)return;
 if(!prepared||prepared.signature!==settings()||!$('confirm').checked){$('result').textContent='Preview and confirm first.';return}
 if(active){$('result').textContent='Stop gateway test and reconnect the sign first.';return}
 if(!verified||!device?.gatt?.connected){$('result').textContent='Select and connect the sign first, then preview again.';return}
 if(!names[String(device.id).toUpperCase()]){$('result').textContent='Identify and remember this physical sign first.';return}
 if(names[String(device.id).toUpperCase()]!==prepared.target){$('result').textContent='Preview sign does not match connected sign. Select its profile and preview again.';return}
 const selected=device, job=prepared;let chr, onValue, responses=0, lastResponse=0, transmitted=0;
 uploadRunning=true;busy=true;$('send').disabled=true;$('confirm').checked=false;
 $('result').textContent='Uploading to '+label(selected);
 try{
  const srv=await selected.gatt.getPrimaryService(service);chr=await srv.getCharacteristic(characteristic);
  const ensure=()=>{if(device!==selected||!selected.gatt.connected||!wanted||document.visibilityState!=='visible')throw Error('Sign disconnected or page not visible; upload stopped.');};
  let listen=false;
  if(chr.properties.notify||chr.properties.indicate){
    onValue=e=>{const v=e.target.value;responses++;lastResponse=Date.now();log('Sign reply '+Array.from(new Uint8Array(v.buffer,v.byteOffset,v.byteLength),n=>n.toString(16).padStart(2,'0')).join(' '))};
    chr.addEventListener('characteristicvaluechanged',onValue);
    try{await chr.startNotifications();listen=true}catch(e){log('Notifications unavailable: '+String(e))}
  }
  const write=chr.properties.writeWithoutResponse&&typeof chr.writeValueWithoutResponse==='function'?v=>chr.writeValueWithoutResponse(v):chr.properties.write&&typeof chr.writeValueWithResponse==='function'?v=>chr.writeValueWithResponse(v):null;
  if(!write)throw Error('No supported write method exposed by this browser');
  const sendFrame=async(frame)=>{for(let i=0;i<frame.length;i+=job.mtu){ensure();await write(frame.slice(i,i+job.mtu));await delay(35)}};
  ensure();
  for(const frame of job.frames){
    const before=responses;await sendFrame(frame);transmitted++;
    if(listen){const until=Date.now()+1200;while(responses===before&&Date.now()<until){ensure();await delay(50)}}else await delay(220);
    $('result').textContent='Transmitted '+transmitted+'/'+job.frames.length+' data frames';
  }
  ensure();if(!job.kind){await delay(650);await sendFrame(packet([6,job.mode]));await delay(250);ensure();log('Post-upload mode command '+job.mode+' submitted')}else log('Graphic frames submitted without text mode override');
  $('result').textContent='All '+transmitted+(job.kind?' graphic data frames submitted; ':' frames and display mode submitted; ')+responses+' reply events. Verify the display, disconnect, then power-cycle it to confirm persistence.';
  log('Upload completed locally; visual and persistence verification required.');
 }catch(e){$('result').textContent='Stopped after '+transmitted+' data frames: '+String(e);log($('result').textContent)}
 finally{if(chr&&onValue)chr.removeEventListener('characteristicvaluechanged',onValue);busy=false;uploadRunning=false;nextTry=Date.now()+10000;update();$('send').disabled=!prepared}
};

$('ledSpeed').onchange=()=>{saveDisplayPrefs();$('artDelay').value=String([2200,1600,1200,900,650][Number($('ledSpeed').value)-1]);invalidate()};$('ledBrightness').oninput=()=>{$('brightnessValue').textContent=$('ledBrightness').value+'%';saveDisplayPrefs()};loadDisplayPrefs();
$('applyDisplay').onclick=async()=>{if(busy||uploadRunning)return;if(active||!verified||!device?.gatt?.connected||!wanted||names[String(device.id).toUpperCase()]!==$('target').value){$('result').textContent='Connect the matching known sign first.';return}const target=device, speed=Number($('ledSpeed').value), brightness=Number($('ledBrightness').value);if(![1,2,3,4,5].includes(speed)||!Number.isInteger(brightness)||brightness<10||brightness>100)return;busy=true;$('applyDisplay').disabled=true;try{const s=await target.gatt.getPrimaryService(service),c=await s.getCharacteristic(characteristic);for(const bytes of [[7,[16,32,64,128,192][speed-1]],[8,Math.round(brightness*255/100)]]){if(target!==device||!wanted||!target.gatt.connected||document.visibilityState!=='visible')throw Error('Connection changed');const cmd=packet(bytes);if(c.properties.writeWithoutResponse&&typeof c.writeValueWithoutResponse==='function')await c.writeValueWithoutResponse(cmd);else if(c.properties.write&&typeof c.writeValueWithResponse==='function')await c.writeValueWithResponse(cmd);else throw Error('Write method unavailable');await delay(150)}saveDisplayPrefs();$('result').textContent='Speed and brightness commands submitted. Verify physical display; picture timing requires resend.';log($('result').textContent)}catch(e){$('result').textContent='Display adjustment failed: '+String(e);log($('result').textContent)}finally{busy=false;$('applyDisplay').disabled=false;update()}};
$('applyMode').onclick=async()=>{
 if(busy||uploadRunning)return;
 if(active||!verified||!device?.gatt?.connected||!wanted||!names[String(device.id).toUpperCase()]){$('result').textContent='Connect a known sign with gateway test stopped first.';return}
 if(names[String(device.id).toUpperCase()]!==$('target').value){$('result').textContent='Select the matching sign profile first.';return}
 const target=device, value=Number($('mode').value), description=$('mode').selectedOptions[0].textContent;
 if(![1,2,3,4,5].includes(value))return;
 if($('target').value==='Front'&&[1,4,5].includes(value)){$('prepare').onclick();$('result').textContent=prepared?'Front fixed-width modes need a fresh readable preview. Confirm and send below.':'Unable to prepare front mode; check preview details.';return;}
 busy=true;$('applyMode').disabled=true;
 try{
  const s=await target.gatt.getPrimaryService(service), c=await s.getCharacteristic(characteristic);
  if(target!==device||!wanted||!target.gatt.connected||document.visibilityState!=='visible')throw Error('Connection changed');
  const cmd=packet([6,value]);
  if(c.properties.writeWithoutResponse&&typeof c.writeValueWithoutResponse==='function')await c.writeValueWithoutResponse(cmd);
  else if(c.properties.write&&typeof c.writeValueWithResponse==='function')await c.writeValueWithResponse(cmd);
  else throw Error('Write method unavailable');
  log('Mode only: '+description+' ('+value+') command submitted; verify display.');
  $('result').textContent=description+' submitted without replacing the message. Check actual movement.';
 }catch(e){$('result').textContent='Mode command failed: '+String(e);log($('result').textContent)}
 finally{busy=false;$('applyMode').disabled=false;nextTry=Date.now()+10000;update()}
};
try{selfTest();log('Direct upload encoder checks passed')}catch(e){log(String(e));$('prepare').disabled=true}

}

export function mountLedController({anchor=document.querySelector('main')||document.body,controllerUrl='/led-controller/index.html'}={}){
 if(!anchor||document.getElementById('brc-led-command-panel'))return;
 const url=new URL(controllerUrl,location.origin);if(url.origin!==location.origin)throw Error('LED panel must be same-origin');
 const el=document.createElement('section');el.id='brc-led-command-panel';el.style.cssText='margin:12px 0;padding:14px;border:1px solid #555;border-radius:14px;background:#101114;color:#fff;font:16px system-ui';
 const title=document.createElement('h2');title.textContent='LED sign control';title.style.cssText='margin:0 0 8px;font-size:19px';
 const state=document.createElement('p');const isStandalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;const ble=typeof navigator.bluetooth?.requestDevice==='function';state.textContent=(isStandalone?'Installed PWA':'Browser')+' · Bluetooth '+(ble?'exposed':'not exposed');state.style.cssText='margin:0 0 10px;color:#ddd';
 const toggle=document.createElement('button');toggle.type='button';toggle.textContent=ble?'Open LED signs':'Open LED signs';toggle.style.cssText='padding:12px;border:1px solid #777;border-radius:8px;background:#b4232a;color:#fff;font:inherit';
 const full=document.createElement('a');full.href=url.pathname;full.textContent='Open full-screen';full.style.cssText='margin:0 12px;color:#fff'; 
 const instructions=document.createElement('p');instructions.textContent=ble?'Choose one sign while parked. Direct Bluetooth runs in this page. Full-screen controller remains available as a fallback.':'This browser does not expose Bluetooth. Try a Bluetooth-capable browser with the full-screen address; the installed PWA may not support direct control.';instructions.style.cssText='font-size:14px;color:#ddd';
 let frame=null,direct=null;toggle.addEventListener('click',()=>{if(ble){if(!direct){direct=document.createElement('div');el.append(direct);mountInlineLed(direct);toggle.setAttribute('aria-expanded','true');toggle.textContent='Hide LED controls';}else{direct.hidden=!direct.hidden;direct.style.display=direct.hidden?'none':'block';toggle.textContent=direct.hidden?'Show LED controls':'Hide LED controls';toggle.setAttribute('aria-expanded',String(!direct.hidden))}return}if(frame){if(!confirm('Close LED panel? Disconnect first if a transfer is running.'))return;frame.remove();frame=null;toggle.textContent='Open LED signs';return}frame=document.createElement('iframe');frame.title='Big Red LED controller';frame.allow="bluetooth 'self'";frame.referrerPolicy='no-referrer';frame.src=url.pathname;frame.style.cssText='display:block;width:100%;height:80vh;min-height:480px;border:1px solid #555;border-radius:8px;background:#101114';el.append(frame);toggle.textContent='Close LED signs'});
 el.append(title,state,toggle,full,instructions);
 // Installed iOS PWAs cannot acquire Web Bluetooth from an embedded browser.
 // Reuse the existing paired relay, without exposing any rider or dispatch APIs.
 const relayUrl='https://bigred-led-gateway-sandbox.bigredtransportation.workers.dev/relay/message-control';
 const relay=document.createElement('details');relay.id='brc-led-relay-panel';
 const summary=document.createElement('summary');summary.textContent='Paired Bluetooth gateway';
 const help=document.createElement('p');help.textContent='Pair and arm the gateway in Bluefy while parked. Keep Bluefy visible if required. Only the locally connected, verified sign can receive a confirmed command.';
 const open=document.createElement('a');open.href=relayUrl;open.target='_blank';open.rel='noopener noreferrer';open.textContent='Open full-screen relay controls';open.style.color='#fff';
 let relayFrame=null;
 relay.addEventListener('toggle',()=>{if(!relay.open||relayFrame)return;relayFrame=document.createElement('iframe');relayFrame.title='Big Red LED paired controls';relayFrame.referrerPolicy='no-referrer';relayFrame.setAttribute('sandbox','allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');relayFrame.allow='clipboard-write';relayFrame.src=relayUrl;relayFrame.style.cssText='display:block;width:100%;height:75vh;min-height:420px;border:1px solid #555;border-radius:8px;background:#101114';relay.append(relayFrame)});
 relay.append(summary,help,open);el.append(relay);anchor.prepend(el);return el;
}
