// Isolated UI preparation. No network calls or booking submission.
// Mount only after the owner-create backend capability is verified.
export function mountManualRideTypeFields(container,{enabled=false,onChange=()=>{}}={}){
 if(!enabled)return null;
 const doc=container.ownerDocument;
 const field=(label,control)=>{const wrap=doc.createElement('label');wrap.append(doc.createTextNode(label),control);return wrap};
 const type=doc.createElement('select');
 for(const [value,label] of [['standard','Standard Ride'],['excursion','Private Excursion']]){
  const option=doc.createElement('option');option.value=value;option.textContent=label;type.append(option);
 }
 const details=doc.createElement('fieldset');
 const legend=doc.createElement('legend');legend.textContent='Excursion details';details.append(legend);
 const eventName=doc.createElement('input');eventName.type='text';eventName.maxLength=120;
 const eventAddress=doc.createElement('input');eventAddress.type='text';eventAddress.maxLength=200;
 const duration=doc.createElement('input');duration.type='number';duration.min='60';duration.step='15';duration.value='60';
 details.append(field('Event name',eventName),field('Event address (optional)',eventAddress),field('Duration (minutes)',duration));
 const note=doc.createElement('p');note.textContent='$60 per hour · $60 reservation payment required. Driver approval and verified payment are required before confirmation.';details.append(note);
 const consent=doc.createElement('input');consent.type='checkbox';details.append(field('Customer has accepted the excursion terms',consent));
 const root=doc.createElement('div');root.append(field('Ride type',type),details);container.append(root);
 function read(){
  if(type.value==='standard')return {kind:'standard'};
  return {kind:'excursion',eventName:eventName.value.trim(),eventAddress:eventAddress.value.trim(),durationMinutes:Number(duration.value),customerAcceptedTerms:consent.checked};
 }
 function sync(){
  const active=type.value==='excursion';details.hidden=!active;details.disabled=!active;
  eventName.required=duration.required=consent.required=active;
  onChange(read());
 }
 function reset(){type.value='standard';eventName.value=eventAddress.value='';duration.value='60';consent.checked=false;sync()}
 type.addEventListener('change',()=>{consent.checked=false;sync()});
 for(const control of [eventName,eventAddress,duration])control.addEventListener('input',()=>{consent.checked=false;onChange(read())});
 consent.addEventListener('change',()=>onChange(read()));
 sync();
 return {read,reset,dispose:()=>root.remove()};
}
