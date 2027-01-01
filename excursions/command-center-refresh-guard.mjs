// Owner page only. Background polling must not overwrite an in-progress
// dispatch operation, focused native control, or a newer explicit refresh.
export function createCommandCenterRefresh({workActive,read,apply,onError}){
 let revision=0,backgroundPending=false;
 return async function refresh(background=false){
  if(background&&(backgroundPending||workActive()))return {status:'deferred'};
  const request=++revision;
  if(background)backgroundPending=true;
  try{
   const result=await read();
   if(request!==revision||background&&workActive())return {status:'deferred'};
   if(result===null)return {status:'superseded'};
   if(!Array.isArray(result))throw Error('Dispatch response unavailable');
   apply(result);
   return {status:'applied'};
  }catch(error){
   if(request!==revision||background&&workActive())return {status:'deferred'};
   onError(error,background);
   return {status:'unavailable'};
  }finally{if(background)backgroundPending=false}
 };
}
const replacement=`
function commandCenterWorkActive(){
 const list=$('dispatchList'),active=document.activeElement;
 return document.hidden||Boolean(document.querySelector('.drawer.show'))||
 Boolean(list?.querySelector('button[data-ride-edit]:disabled,button[data-ride-payment]:disabled,select[data-ride-status]:disabled'))||
 Boolean(active&&list?.contains(active)&&active.matches('select,input,textarea,[contenteditable="true"]'));
}
const refreshCommandCenterBookings=(${createCommandCenterRefresh.toString()})({
 workActive:commandCenterWorkActive,
 read:async()=>secureDriverRelease?(await secureDriverClient()).list('all'):jsonFetch(API.bookings+'/api/driver/bookings?scope='+state.scope+'&t='+Date.now(),{},'bookings'),
 apply:data=>{state.bookings=data;if(secureDriverRelease)markHealth('bookings',true,'Secure dispatch connected');renderDispatch();renderRideGlance();window.__brcPlaceExcursions?.()},
 onError:(_error,background)=>{markHealth('bookings',false,'Dispatch unavailable; last verified rides retained. Use Dispatch refresh to retry.');if(!background)toast('Dispatch refresh failed; last verified rides retained')}
});
function loadBookings(options){return refreshCommandCenterBookings(options?.background===true)}
`;
export function enhanceCommandCenterRefresh(html){
 // Scope to exact interactive protected Command Center anchors. If drifted
 // (including lightweight runtime fixtures), retain the original page.
 const start='async function loadBookings(){try{',end='async function updateRide(id,status){try{';
 const periodic="setInterval(()=>{if(!document.hidden&&state.scope==='active')loadBookings()},60000)";
 const visible="if(!document.hidden){renderAlertToggle();loadBookings();pollMusic();";
 const onchange="$('dispatchList').onchange=e=>{if(e.target.dataset.rideStatus)updateRide(e.target.dataset.rideStatus,e.target.value)};";
 if([start,end,periodic,visible,onchange].some(anchor=>html.split(anchor).length!==2))return html;
 const lo=html.indexOf(start),hi=html.indexOf(end,lo);
 if(hi<=lo||!html.slice(lo,hi).includes(".list('all')")||!html.slice(lo,hi).includes('window.__brcPlaceExcursions?.()'))return html;
 let next=html.slice(0,lo)+replacement+html.slice(hi);
 next=next.replace(periodic,"setInterval(()=>{if(!document.hidden&&state.scope==='active')loadBookings({background:true})},60000)")
  .replace(visible,"if(!document.hidden){renderAlertToggle();loadBookings({background:true});pollMusic();")
  .replace(onchange,"$('dispatchList').onchange=async e=>{const input=e.target;if(!input.dataset.rideStatus||input.disabled)return;input.disabled=true;try{await updateRide(input.dataset.rideStatus,input.value)}finally{input.disabled=false}};");
 // Protect slow drawer loads from overwriting edits made while awaiting a read.
 const mapLine=next.split('\n').filter(l=>l.trimStart().startsWith('async function loadLiveMap(){try{')&&l.includes("$('liveCaption').value=d.caption||''"));
 if(mapLine.length===1)next=next.replace(mapLine[0],()=>"let liveMapReadEpoch=0;async function loadLiveMap(){const epoch=++liveMapReadEpoch,field=$('liveCaption'),before=field.value;try{const d=await jsonFetch(API.post+'/current?t='+Date.now());if(epoch===liveMapReadEpoch&&field.value===before)field.value=d.caption||''}catch{}}");
 const tickerLine=next.split('\n').filter(l=>l.trimStart().startsWith('async function loadTicker(){try{')&&l.includes("$('tickerMessage').value=d.message||''"));
 if(tickerLine.length===1)next=next.replace(tickerLine[0],()=>"let tickerReadEpoch=0;async function loadTicker(){const epoch=++tickerReadEpoch,fields=[$('tickerActive'),$('tickerMessage'),$('tickerExpires')],before=fields.map(f=>f.value);try{const d=await jsonFetch(API.ticker+'?t='+Date.now(),{},'ticker');if(epoch!==tickerReadEpoch||fields.some((f,i)=>f.value!==before[i]))return;fields[0].value=String(!!d.active);fields[1].value=d.message||'';fields[2].value=localValue(d.expires)}catch{}}");
 // Reconcile the existing saved GPS tracking preference after a verified
 // status read (including initial load). Poll only status, not extra routes
 // or location writes, while visible; never enable tracking on the owner's behalf.
 const oldManage="function manageGps(){if(state.gpsTimer){clearInterval(state.gpsTimer);state.gpsTimer=null}if(!state.tracking||!['online','away'].includes(state.status))return;sendGps();state.gpsTimer=setInterval(sendGps,60000)}";
 const oldGps="function sendGps(){if(!navigator.geolocation)return;navigator.geolocation.getCurrentPosition(async p=>{try{";
 const statusReceipt="renderStatus();state.lastStatus=data;";
 const hideTimer="if(state.gpsTimer)clearInterval(state.gpsTimer)";
 const mainInterval="setInterval(()=>{if(!document.hidden&&state.scope==='active')loadBookings({background:true})},60000)";
 const anchors=[oldManage,oldGps,statusReceipt,hideTimer,mainInterval];
 if(anchors.every(x=>next.split(x).length===2)){
  const manage=`
function gpsTrackingAllowed(){return state.tracking&&['online','away'].includes(state.status)}
function manageGps(){
 if(!gpsTrackingAllowed()){
  if(state.gpsTimer!==null){clearInterval(state.gpsTimer);state.gpsTimer=null}
  return
 }
 if(state.gpsTimer!==null)return;
 sendGps();state.gpsTimer=setInterval(sendGps,60000)
}
let effectiveGpsReadPending=false;
async function refreshEffectiveGpsStatus(){
 if(document.hidden||effectiveGpsReadPending||$('saveStatusBtn').disabled)return;
 const prior=state.status;effectiveGpsReadPending=true;
 try{
  const data=await jsonFetch(API.status+'/status?t='+Date.now(),{},'status');
  if($('saveStatusBtn').disabled||state.status!==prior)return;
  const current=data?.status;
  if(!['online','away','offline'].includes(current)){markHealth('status',false,'Effective availability unavailable; last verified status retained');return}
  const selected=$('statusSelect').value,unsaved=selected!==prior;
  state.status=current;state.lastStatus=data;
  if(current!==prior){renderStatus();if(unsaved)$('statusSelect').value=selected;if(typeof updateSonaModeControl==='function')updateSonaModeControl()}
  manageGps()
 }catch{/* jsonFetch retains the visible connection failure; no background toast */}
 finally{effectiveGpsReadPending=false}
}
`;
  next=next.replace(oldManage,()=>manage)
   .replace(oldGps,"function sendGps(){if(!gpsTrackingAllowed()||!navigator.geolocation)return;navigator.geolocation.getCurrentPosition(async p=>{if(!gpsTrackingAllowed())return;try{")
   .replace(statusReceipt,"renderStatus();state.lastStatus=data;manageGps();")
   .replace(hideTimer,"if(state.gpsTimer!==null){clearInterval(state.gpsTimer);state.gpsTimer=null}")
   .replace(mainInterval,mainInterval+";setInterval(()=>{if(!document.hidden)void refreshEffectiveGpsStatus()},60000)");
 }
 return next;
}
