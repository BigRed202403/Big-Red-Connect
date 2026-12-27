// Owner-only Command Center enhancement. Feature-gated at the protected HTML route.
export function shouldAnnounceSonaOnline(receipt,now=Date.now()){
  return ['updated','unchanged'].includes(receipt?.sonaSync)&&receipt?.sonaIntake?.routing==='on-duty'&&receipt?.sonaIntake?.effectiveStatus==='online'&&Number.isFinite(receipt?.sonaIntake?.expiresAt)&&receipt.sonaIntake.expiresAt>now;
}
export function sonaStatusSummary(data,publicStatus){
  if(!data||!['on-duty','off-duty'].includes(data.routing))return 'Sona synchronization unavailable';
  const mode=data.operatingMode==='driving'?'Driving':data.operatingMode==='non-driving'?'Non-driving':'No shift';
  const effective=data.effectiveStatus==='online'?'Online':data.effectiveStatus==='away'?'Limited availability':'Offline';
  const route=data.routing==='on-duty'?'All requests':'Future requests & existing reservations only';
  const verified=['updated','unchanged'].includes(data.lastSync);
  const sync=verified?'Synced':data.lastSync==='dry-run'?'Dry run — not live':data.lastSync==='retry-pending'?'Sync failed — retry pending':'Not verified';
  const cutoff=Number.isFinite(data.shiftExpiresAt)?' • Cutoff '+new Date(data.shiftExpiresAt).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'}):'';
  const discrepancy=publicStatus&&publicStatus!==data.effectiveStatus?' • Website status differs':'';
  const approved=data.reservationApproval;
  const exception=approved&&Number.isFinite(approved.startsAt)&&Number.isFinite(approved.endsAt)?' • Reservation exception approved: '+new Date(approved.startsAt).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' to '+new Date(approved.endsAt).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
  return mode+cutoff+' • Effective: '+effective+' • '+(verified?'Intake: ':'Desired intake: ')+route+' • '+sync+discrepancy+exception;
}
const controls=`<div id="sonaControls" style="margin:12px 0">
<label for="sonaMode" style="display:block;font-weight:700;margin-bottom:6px;">Operating mode</label>
<select class="field" id="sonaMode" aria-label="Operating mode"><option value="">Keep current / automatic</option><option value="driving">Driving — 4 AM cutoff</option><option value="non-driving">Non-driving — 11 PM cutoff</option></select>
<p id="sonaReadout" role="status" aria-live="polite" style="font-size:.9rem;margin:8px 0">Checking Sona synchronization…</p>
</div>`;
export function enhanceSonaCommandCenter(html,{reservations=false}={}){
  // Exact unique anchors: reject drift rather than silently generate a partly wired page.
  const replace=(before,after)=>{if(html.split(before).length!==2)throw Error('Sona Command Center anchor mismatch');html=html.replace(before,()=>after)};
  replace('        <div class="vehicle-control" style="margin:12px 0;">',controls+'        <div class="vehicle-control" style="margin:12px 0;">');
  replace('async function loadStatus(){',shouldAnnounceSonaOnline.toString()+'\n'+sonaStatusSummary.toString()+`
let sonaSavePending=false,sonaHealthRevision=0;
let sonaStatusRefreshPending=false,sonaStatusWriteRevision=0;
async function refreshSharedAvailability(){
  if(document.hidden||sonaSavePending||sonaStatusRefreshPending)return;
  sonaStatusRefreshPending=true;
  const revision=sonaStatusWriteRevision;
  try{
    const data=await jsonFetch(API.status+'/status?t='+Date.now(),{},'status');
    if(sonaSavePending||revision!==sonaStatusWriteRevision||!['online','away','offline'].includes(data?.status))return;
    const selected=$('statusSelect').value,dirty=selected!==state.status;
    if(data.status!==state.status){
      state.status=data.status;
      renderStatus();
      manageGps();
      if(dirty)$('statusSelect').value=selected;
      updateSonaModeControl();
    }
    state.lastStatus=data;
    await loadSonaAvailability();
  }catch{ /* Keep last verified status; jsonFetch marks health failure. */ }
  finally{sonaStatusRefreshPending=false}
}
async function loadSonaAvailability(){
  const revision=++sonaHealthRevision;
  try{const data=await jsonFetch('/secure-admin/sona-availability');if(revision!==sonaHealthRevision)return;$('sonaReadout').textContent=sonaStatusSummary(data,state.status)}
  catch{if(revision===sonaHealthRevision)$('sonaReadout').textContent='Sona synchronization unavailable — website status is not proof of Quo routing'}
}
function updateSonaModeControl(){
  const mode=$('sonaMode');mode.disabled=sonaSavePending||$('statusSelect').value==='offline';
  if($('statusSelect').value==='offline')mode.value='';
}
async function loadStatus(){`);
  replace('state.lastStatus=data;await loadLocation()','state.lastStatus=data;updateSonaModeControl();void loadSonaAvailability();await loadLocation()');
  replace("  const wasOnline=state.status==='online';\n  try{\n    await jsonFetch(\`\${API.status}/status\`,{\n      method:'PUT',\n      headers:{'Content-Type':'application/json'},",`  const wasOnline=state.status==='online';
  if(sonaSavePending)return;
  sonaSavePending=true;
  ++sonaStatusWriteRevision;
  $('saveStatusBtn').disabled=true;
  $('statusSelect').disabled=true;
  const mode=newStatus==='offline'?'':$('sonaMode').value;
  updateSonaModeControl();
  ++sonaHealthRevision;
  try{
    const receipt=await jsonFetch(\`\${API.status}/status\`,{
      method:'PUT',
      headers:{'Content-Type':'application/json',...(['driving','non-driving'].includes(mode)?{'X-BRC-Sona-Operating-Mode':mode}:{})},`);
  replace("    if(!wasOnline&&newStatus==='online'){",`    $('sonaMode').value='';
    if(!['updated','unchanged'].includes(receipt?.sonaSync)){
      toast('Status saved • Sona not verified');
    }else if(!wasOnline&&newStatus==='online'&&shouldAnnounceSonaOnline(receipt)){`);
  replace("    toast('Status save failed');\n  }\n}",`    toast('Status save failed');
  }finally{
    sonaSavePending=false;
    $('saveStatusBtn').disabled=false;
    $('statusSelect').disabled=false;
    updateSonaModeControl();
    void refreshSharedAvailability();
  }
}`);
  replace("$('saveStatusBtn').onclick=saveStatus;","$('saveStatusBtn').onclick=saveStatus;$('statusSelect').addEventListener('change',updateSonaModeControl);");
  replace("setInterval(pollMusic,10000);","setInterval(pollMusic,10000);setInterval(()=>{void refreshSharedAvailability()},15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshSharedAvailability()});window.addEventListener('pageshow',()=>{void refreshSharedAvailability()});");
  if(reservations){
    replace('<p id="sonaReadout"',`<details id="sonaReservationPanel" style="margin:8px 0"><summary>Reservation exception</summary>
<p style="font-size:.9rem">Extend Online intake for one confirmed reservation. Limited Availability and Offline still block immediate requests.</p>
<button class="btn ghost" id="sonaReservationLoad" type="button">Load confirmed reservations</button>
<select class="field" id="sonaReservationSelect" aria-label="Confirmed reservation" disabled><option value="">Select a reservation</option></select>
<button class="btn red" id="sonaReservationApprove" type="button" disabled>Approve exception</button>
<button class="btn ghost" id="sonaReservationClear" type="button">Clear exception</button>
<p id="sonaReservationMessage" role="status" aria-live="polite" style="font-size:.9rem"></p>
</details><p id="sonaReadout"`);
    replace('async function loadStatus(){',`
let sonaReservationBusy=false;
function updateSonaReservationButtons(){
  $('sonaReservationLoad').disabled=sonaReservationBusy;
  $('sonaReservationSelect').disabled=sonaReservationBusy||$('sonaReservationSelect').options.length<2;
  $('sonaReservationApprove').disabled=sonaReservationBusy||!$('sonaReservationSelect').value||state.status==='offline';
  $('sonaReservationClear').disabled=sonaReservationBusy;
}
async function loadSonaReservations(){
  if(sonaReservationBusy)return;
  sonaReservationBusy=true;updateSonaReservationButtons();
  const select=$('sonaReservationSelect');select.replaceChildren();
  const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Select a reservation';select.append(placeholder);
  try{
    const data=await jsonFetch('/secure-admin/sona-reservation');
    if(!Array.isArray(data?.reservations))throw Error('Invalid response');
    for(const r of data.reservations){
      if(!/^[A-Za-z0-9_-]{1,200}$/.test(r?.bookingId??'')||!Number.isFinite(r.startsAt)||!Number.isFinite(r.endsAt))continue;
      const option=document.createElement('option');option.value=r.bookingId;
      option.textContent=(r.kind==='excursion'?'Excursion':'Regular reservation')+' • '+fmt(r.startsAt)+' – '+fmt(r.endsAt);
      select.append(option);
    }
    $('sonaReservationMessage').textContent=select.options.length>1?'Select a confirmed reservation window.':'No eligible confirmed reservations.';
  }catch{$('sonaReservationMessage').textContent='Unable to load confirmed reservations.'}
  finally{sonaReservationBusy=false;updateSonaReservationButtons()}
}
async function saveSonaReservation(clear=false){
  if(sonaReservationBusy)return;
  const bookingId=clear?null:$('sonaReservationSelect').value;
  if(!clear&&(!bookingId||state.status==='offline'))return;
  sonaReservationBusy=true;updateSonaReservationButtons();
  try{
    const response=await jsonFetch('/secure-admin/sona-reservation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId})});
    const verified=['updated','unchanged'].includes(response?.status);
    $('sonaReservationMessage').textContent=verified?(clear?'Exception cleared.':'Exception approved; applies only while Online.'):'Exception change not verified — check Sona synchronization.';
  }catch{$('sonaReservationMessage').textContent='Exception not approved or service unavailable. Existing status unchanged.'}
  finally{sonaReservationBusy=false;updateSonaReservationButtons();void loadSonaAvailability()}
}
async function loadStatus(){`);
    replace("if($('statusSelect').value==='offline')mode.value='';","if($('statusSelect').value==='offline')mode.value='';updateSonaReservationButtons();");
    replace("$('statusSelect').addEventListener('change',updateSonaModeControl);","$('statusSelect').addEventListener('change',updateSonaModeControl);$('sonaReservationLoad').onclick=loadSonaReservations;$('sonaReservationSelect').onchange=updateSonaReservationButtons;$('sonaReservationApprove').onclick=()=>saveSonaReservation();$('sonaReservationClear').onclick=()=>saveSonaReservation(true);");
  }
  return html;
}
