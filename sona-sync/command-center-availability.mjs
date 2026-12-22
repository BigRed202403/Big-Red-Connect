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
  return mode+cutoff+' • Effective: '+effective+' • '+(verified?'Intake: ':'Desired intake: ')+route+' • '+sync+discrepancy;
}
const controls=`<div id="sonaControls" style="margin:12px 0">
<label for="sonaMode" style="display:block;font-weight:700;margin-bottom:6px;">Operating mode</label>
<select class="field" id="sonaMode" aria-label="Operating mode"><option value="">Keep current / automatic</option><option value="driving">Driving — 4 AM cutoff</option><option value="non-driving">Non-driving — 11 PM cutoff</option></select>
<p id="sonaReadout" role="status" aria-live="polite" style="font-size:.9rem;margin:8px 0">Checking Sona synchronization…</p>
</div>`;
export function enhanceSonaCommandCenter(html){
  // Exact unique anchors: reject drift rather than silently generate a partly wired page.
  const replace=(before,after)=>{if(html.split(before).length!==2)throw Error('Sona Command Center anchor mismatch');html=html.replace(before,()=>after)};
  replace('        <div class="vehicle-control" style="margin:12px 0;">',controls+'        <div class="vehicle-control" style="margin:12px 0;">');
  replace('async function loadStatus(){',shouldAnnounceSonaOnline.toString()+'\n'+sonaStatusSummary.toString()+`
let sonaSavePending=false,sonaHealthRevision=0;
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
    void loadSonaAvailability();
  }
}`);
  replace("$('saveStatusBtn').onclick=saveStatus;","$('saveStatusBtn').onclick=saveStatus;$('statusSelect').addEventListener('change',updateSonaModeControl);");
  replace("setInterval(pollMusic,10000);","setInterval(pollMusic,10000);setInterval(()=>{if(!document.hidden&&!sonaSavePending)void loadSonaAvailability()},60000);");
  return html;
}
