export function mountLedController({anchor=document.querySelector('main')||document.body,controllerUrl='/led-controller/index.html'}={}){
 if(!anchor||document.getElementById('brc-led-command-panel'))return;
 const url=new URL(controllerUrl,location.origin);if(url.origin!==location.origin)throw Error('LED panel must be same-origin');
 const el=document.createElement('section');el.id='brc-led-command-panel';el.style.cssText='margin:12px 0;padding:14px;border:1px solid #555;border-radius:14px;background:#101114;color:#fff;font:16px system-ui';
 const title=document.createElement('h2');title.textContent='LED sign control';title.style.cssText='margin:0 0 8px;font-size:19px';
 const state=document.createElement('p');const isStandalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;const ble=typeof navigator.bluetooth?.requestDevice==='function';state.textContent=(isStandalone?'Installed PWA':'Browser')+' · Bluetooth '+(ble?'exposed':'not exposed');state.style.cssText='margin:0 0 10px;color:#ddd';
 const toggle=document.createElement('button');toggle.type='button';toggle.textContent=ble?'Open LED signs (full-screen)':'Open LED signs';toggle.style.cssText='padding:12px;border:1px solid #777;border-radius:8px;background:#b4232a;color:#fff;font:inherit';
 const full=document.createElement('a');full.href=url.pathname;full.textContent='Open full-screen';full.style.cssText='margin:0 12px;color:#fff'; 
 const instructions=document.createElement('p');instructions.textContent=ble?'Choose one sign while parked. Direct Bluetooth opens full-screen to avoid embedded browser connection issues.':'This browser does not expose Bluetooth. Try a Bluetooth-capable browser with the full-screen address; the installed PWA may not support direct control.';instructions.style.cssText='font-size:14px;color:#ddd';
 let frame=null;toggle.addEventListener('click',()=>{if(ble){location.assign(url.href);return}if(frame){if(!confirm('Close LED panel? Disconnect first if a transfer is running.'))return;frame.remove();frame=null;toggle.textContent='Open LED signs';return}frame=document.createElement('iframe');frame.title='Big Red LED controller';frame.allow="bluetooth 'self'";frame.referrerPolicy='no-referrer';frame.src=url.pathname;frame.style.cssText='display:block;width:100%;height:80vh;min-height:480px;border:1px solid #555;border-radius:8px;background:#101114';el.append(frame);toggle.textContent='Close LED signs'});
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
