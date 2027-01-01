import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createCommandCenterRefresh,enhanceCommandCenterRefresh} from './command-center-refresh-guard.mjs';
const pending=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
test('background skips active work before reading and after an in-flight read',async()=>{
 let busy=true,reads=0,applied=[];let p=pending();
 const refresh=createCommandCenterRefresh({workActive:()=>busy,read:()=>{reads++;return p.promise},apply:data=>applied.push(data),onError:()=>assert.fail()});
 assert.equal((await refresh(true)).status,'deferred');assert.equal(reads,0);
 busy=false;const running=refresh(true);assert.equal(reads,1);
 assert.equal((await refresh(true)).status,'deferred');assert.equal(reads,1);
 busy=true;p.resolve(['late']);assert.equal((await running).status,'deferred');assert.deepEqual(applied,[]);
 busy=false;p=pending();const next=refresh(true);p.resolve(['fresh']);assert.equal((await next).status,'applied');assert.deepEqual(applied,[['fresh']]);
});
test('explicit refresh wins racing automatic response and null/failed data retain prior rows',async()=>{
 let reads=[],applied=[],errors=[],busy=false;
 const refresh=createCommandCenterRefresh({workActive:()=>busy,read:()=>{const p=pending();reads.push(p);return p.promise},apply:v=>applied.push(v),onError:(e,b)=>errors.push([e.message,b])});
 const auto=refresh(true);busy=true;const manual=refresh();assert.equal(reads.length,2);
 reads[1].resolve(['current']);assert.equal((await manual).status,'applied');busy=false;reads[0].resolve(['old']);assert.equal((await auto).status,'deferred');assert.deepEqual(applied,[['current']]);
 const superseded=refresh();reads[2].resolve(null);assert.equal((await superseded).status,'superseded');assert.deepEqual(applied,[['current']]);
 const failed=refresh(true);reads[3].reject(Error('fixture failure'));assert.equal((await failed).status,'unavailable');assert.deepEqual(errors,[['fixture failure',true]]);assert.deepEqual(applied,[['current']]);
});
test('real anchor-shaped script guards automatic and user form reads without altering unmatched releases',async()=>{
 const source=String.raw`let secureDriverRelease=true;
 async function loadBookings(){try{
  const data=await (await secureDriverClient()).list('all');if(data===null)return;state.bookings=data;
  renderDispatch();renderRideGlance();window.__brcPlaceExcursions?.()
 }catch{}}
 async function updateRide(id,status){try{}catch{}}
 function wire(){
 $('dispatchList').onchange=e=>{if(e.target.dataset.rideStatus)updateRide(e.target.dataset.rideStatus,e.target.value)};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){renderAlertToggle();loadBookings();pollMusic();}});
 setInterval(()=>{if(!document.hidden&&state.scope==='active')loadBookings()},60000);
 }
 async function loadLiveMap(){try{const d=await jsonFetch('map');$('liveCaption').value=d.caption||''}catch{}}
 async function loadTicker(){try{const d=await jsonFetch('ticker',{},'ticker');$('tickerActive').value=String(!!d.active);$('tickerMessage').value=d.message||'';$('tickerExpires').value=localValue(d.expires)}catch{}}
 `;
 const changed=enhanceCommandCenterRefresh(source);assert.notEqual(changed,source);assert.equal(enhanceCommandCenterRefresh('no anchors'),'no anchors');
 assert.match(changed,/loadBookings\(\{background:true\}\)/);assert.match(changed,/input.disabled=true/);assert.match(changed,/window.__brcPlaceExcursions/);
 const fields={liveCaption:{value:'original'},tickerActive:{value:'true'},tickerMessage:{value:'original'},tickerExpires:{value:''}};
 const calls=[];const ctx={document:{},window:{},$:(k)=>fields[k],API:{post:'map',ticker:'ticker'},localValue:v=>v,jsonFetch:()=>{const p=pending();calls.push(p);return p.promise}};
 vm.createContext(ctx);new vm.Script(changed).runInContext(ctx);
 const m=vm.runInContext('loadLiveMap()',ctx);fields.liveCaption.value='operator typing';calls[0].resolve({caption:'remote'});await m;assert.equal(fields.liveCaption.value,'operator typing');
 const t=vm.runInContext('loadTicker()',ctx);fields.tickerMessage.value='operator editing';calls[1].resolve({active:false,message:'old',expires:'later'});await t;assert.equal(fields.tickerMessage.value,'operator editing');assert.equal(fields.tickerActive.value,'true');
 const t2=vm.runInContext('loadTicker()',ctx);calls[2].resolve({active:false,message:'verified',expires:'later'});await t2;assert.equal(fields.tickerMessage.value,'verified');assert.equal(fields.tickerActive.value,'false');
});

test('verified availability starts saved GPS once, stops on external Offline and suppresses a late position',async()=>{
 const source=String.raw`let secureDriverRelease=true;
 async function loadBookings(){try{
  const data=await (await secureDriverClient()).list('all');if(data===null)return;state.bookings=data;
  renderDispatch();renderRideGlance();window.__brcPlaceExcursions?.()
 }catch{}}
 async function updateRide(id,status){try{}catch{}}
 function wire(){
 $('dispatchList').onchange=e=>{if(e.target.dataset.rideStatus)updateRide(e.target.dataset.rideStatus,e.target.value)};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){renderAlertToggle();loadBookings();pollMusic();}});
 setInterval(()=>{if(!document.hidden&&state.scope==='active')loadBookings()},60000);
 }
 function manageGps(){if(state.gpsTimer){clearInterval(state.gpsTimer);state.gpsTimer=null}if(!state.tracking||!['online','away'].includes(state.status))return;sendGps();state.gpsTimer=setInterval(sendGps,60000)}
 function sendGps(){if(!navigator.geolocation)return;navigator.geolocation.getCurrentPosition(async p=>{try{sent.push(p.coords.latitude)}catch{}},()=>{})}
 async function loadStatus(){const data=await jsonFetch('status');state.status=data.status;renderStatus();state.lastStatus=data;}
 function pageHide(){if(state.gpsTimer)clearInterval(state.gpsTimer)}
 `;
 const html=enhanceCommandCenterRefresh(source);assert.match(html,/refreshEffectiveGpsStatus/);assert.match(html,/if\(!gpsTrackingAllowed\(\)\)return;try/);assert.match(html,/state.lastStatus=data;manageGps/);
 const fields={statusSelect:{value:'offline'},saveStatusBtn:{disabled:false}},state={status:'offline',tracking:true,gpsTimer:null},sent=[],position=[],cleared=[],timers=[];
 let status='online';
 const ctx={document:{hidden:false},window:{},state,sent,$:k=>fields[k],API:{status:'status'},jsonFetch:async()=>({status}),markHealth(){},renderStatus:()=>{fields.statusSelect.value=state.status},navigator:{geolocation:{getCurrentPosition:cb=>position.push(cb)}},setInterval:cb=>{timers.push(cb);return timers.length},clearInterval:id=>cleared.push(id)};
 vm.createContext(ctx);new vm.Script(html).runInContext(ctx);
 await vm.runInContext('loadStatus()',ctx);assert.equal(timers.length,1);assert.equal(position.length,1);assert.equal(state.gpsTimer,1);
 await vm.runInContext('refreshEffectiveGpsStatus()',ctx);assert.equal(timers.length,1);assert.equal(position.length,1);
 fields.statusSelect.value='away';status='offline';await vm.runInContext('refreshEffectiveGpsStatus()',ctx);assert.equal(state.status,'offline');assert.equal(state.gpsTimer,null);assert.deepEqual(cleared,[1]);assert.equal(fields.statusSelect.value,'away');
 await position[0]({coords:{latitude:0}});assert.deepEqual(sent,[]);
 state.tracking=false;status='online';await vm.runInContext('refreshEffectiveGpsStatus()',ctx);assert.equal(state.gpsTimer,null);assert.equal(timers.length,1);
});
