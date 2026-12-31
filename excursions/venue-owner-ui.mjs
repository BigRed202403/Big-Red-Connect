// Inline only on the authenticated owner Command Center; never renders raw HTML from data.
export function mountVenueOwnerPanel(){
 const path='/secure-admin/standard-bookings/venue-billing',dispatch='/secure-admin/standard-bookings';
 const node=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
 const panel=node('details'),header=node('summary','Venue billing'),list=node('div'),status=node('p');panel.append(header,status,list);
 panel.style.cssText='margin:12px;padding:12px;border:1px solid #555;border-radius:8px;';
 const button=(label,fn)=>{const n=node('button',label);n.type='button';n.style.margin='4px';n.onclick=async()=>{n.disabled=true;try{await fn()}catch{status.textContent='Review required — no automatic retry.'}finally{n.disabled=false}};return n;};
 const request=async(url,b)=>{const r=await fetch(url,{credentials:'same-origin',cache:'no-store',...(b?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}:{})});if(!r.ok)throw Error();return r.json()};
 const refresh=async()=>{
  const [view,data,accounts]=await Promise.all([request(path),request(dispatch),request('/secure-admin/standard-bookings/venue-accounts')]);if(accounts.status!=='ok')throw Error();list.replaceChildren();
  const rides=data.bookings.filter(x=>x.booking.status==='REQUESTED');
  const active=accounts.accounts.filter(a=>a.status==='active'&&a.requestersConfirmed===true&&a.termsConfirmed===true);
  if(active.length&&rides.length){
   const manual=node('div'),venue=node('select'),rep=node('select'),ride=node('select');
   manual.append(node('h3','Manual venue sponsorship'),node('p','Review the original Quo request before confirming. Create a pending standard ride using Manual Ride first.'));
   for(const a of active){const o=node('option',a.name);o.value=a.id;venue.append(o)}
   const reps=()=>{rep.replaceChildren();const a=active.find(a=>a.id===venue.value);for(const r of a?.representatives??[]){const o=node('option',r.name);o.value=r.phone;rep.append(o)}};
   venue.onchange=reps;reps();
   for(const r of rides){const o=node('option',r.booking.id+' — 
   const row=node('div');row.append(node('p',i.venue_id+' · '+new Date(i.event_at).toLocaleString()+' · '+i.provider_message_id));
   if(i.state==='REVIEWED'){row.append(node('p','Reviewed'));list.append(row);continue;}
   const select=node('select');select.append(node('option','Select reviewed pending ride'));select.firstChild.value='';
   for(const r of rides){const opt=node('option',r.booking.id+' — $'+Number(r.booking.pricing?.estimate??0).toFixed(2));opt.value=r.booking.id;select.append(opt)}
   row.append(select,button('Confirm sponsored ride',async()=>{
    const r=rides.find(x=>x.booking.id===select.value);if(!r)throw Error();
    if(!confirm('I reviewed the original Quo request, authorized requester, sponsorship, trip details, passenger count, exact fare and availability, and personally confirm this ride.'))return;
    const cents=Math.round(r.booking.pricing.estimate*100),account=accounts.accounts.find(a=>a.id===i.venue_id);
    const above=Number.isSafeInteger(account?.fareApprovalThresholdCents)&&cents>account.fareApprovalThresholdCents;
    if(above&&!confirm('This fare exceeds the venue approval limit. Confirm that an authorized venue representative separately approved this exact fare.'))return;
    await request(dispatch+'?id='+encodeURIComponent(r.booking.id),{status:'ACCEPTED',expectedRevision:r.revision,commandId:crypto.randomUUID(),sponsor:{accountId:i.venue_id,inquiryId:i.provider_message_id,requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:cents,...(above?{aboveThresholdApproved:true}:{})}});
    status.textContent='Confirmed. Personally communicate confirmation in Quo.';await refresh();
   }));list.append(row);
  }
  for(const b of view.batches){
   const row=node('div');row.append(node('p',b.accountId+' · '+b.periodStart+' · '+b.count+' rides · $'+(b.totalCents/100).toFixed(2)+' · '+b.state));
   const act=async(action,extra={})=>{const v=await request(path,{action,accountId:b.accountId,...(action==='probe'?{}:{periodStart:b.periodStart}),...extra});status.textContent=v.status;await refresh()};
   row.append(button('Verify Square read access',()=>act('probe')));
   if(!b.invoiceId)row.append(button('Sync / draft',()=>act('sync')));
   if(b.state==='draft'||b.state==='publish_pending')row.append(button('Publish reviewed invoice',()=>confirm('Publish this exact invoice for manual sharing? No automatic charge or message.')&&act('publish',{invoiceId:b.invoiceId,expectedVersion:b.invoiceVersion,totalCents:b.totalCents,explicitPublish:true})));
   if(b.invoiceId&&['outstanding','partial','paid','review'].includes(b.state))row.append(button('Reconcile',()=>act('reconcile')));
   list.append(row);
  }
  if(!view.inquiries.length&&!view.batches.length)list.append(node('p','No venue inquiries or receivables.'));
 };
 panel.insertBefore(button('Refresh',refresh),status);
 panel.addEventListener('toggle',()=>{if(panel.open)refresh().catch(()=>{status.textContent='Venue billing unavailable.'})});
 document.body.append(panel);
}
export const venueOwnerPanelScript=()=>'<script>('+mountVenueOwnerPanel.toString()+')();</script>';
+Number(r.booking.pricing?.estimate??0).toFixed(2));o.value=r.booking.id;ride.append(o)}
   venue.setAttribute('aria-label','Venue');rep.setAttribute('aria-label','Authorized requester');ride.setAttribute('aria-label','Pending ride');
   manual.append(venue,rep,ride,button('Confirm manual sponsored ride',async()=>{
    const a=active.find(a=>a.id===venue.value),r=rides.find(x=>x.booking.id===ride.value);
    if(!a||!r||!a.representatives.some(x=>x.phone===rep.value))throw Error();
    const cents=Math.round(r.booking.pricing.estimate*100);
    if(!confirm('I verified the original Quo request, requester identity, sponsorship, trip details, exact fare and availability. Confirm this ride?'))return;
    const above=Number.isSafeInteger(a.fareApprovalThresholdCents)&&cents>a.fareApprovalThresholdCents;
    if(above&&!confirm('An authorized representative separately approved this exact above-limit fare?'))return;
    await request(dispatch+'?id='+encodeURIComponent(r.booking.id),{status:'ACCEPTED',expectedRevision:r.revision,commandId:crypto.randomUUID(),sponsor:{accountId:a.id,manualRequesterPhone:rep.value,requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:cents,...(above?{aboveThresholdApproved:true}:{})}});
    status.textContent='Confirmed. Personally communicate confirmation in Quo.';await refresh();
   }));list.append(manual);
  }
  for(const i of view.inquiries){
   const row=node('div');row.append(node('p',i.venue_id+' · '+new Date(i.event_at).toLocaleString()+' · '+i.provider_message_id));
   if(i.state==='REVIEWED'){row.append(node('p','Reviewed'));list.append(row);continue;}
   const select=node('select');select.append(node('option','Select reviewed pending ride'));select.firstChild.value='';
   for(const r of rides){const opt=node('option',r.booking.id+' — $'+Number(r.booking.pricing?.estimate??0).toFixed(2));opt.value=r.booking.id;select.append(opt)}
   row.append(select,button('Confirm sponsored ride',async()=>{
    const r=rides.find(x=>x.booking.id===select.value);if(!r)throw Error();
    if(!confirm('I reviewed the original Quo request, authorized requester, sponsorship, trip details, passenger count, exact fare and availability, and personally confirm this ride.'))return;
    const cents=Math.round(r.booking.pricing.estimate*100),account=accounts.accounts.find(a=>a.id===i.venue_id);
    const above=Number.isSafeInteger(account?.fareApprovalThresholdCents)&&cents>account.fareApprovalThresholdCents;
    if(above&&!confirm('This fare exceeds the venue approval limit. Confirm that an authorized venue representative separately approved this exact fare.'))return;
    await request(dispatch+'?id='+encodeURIComponent(r.booking.id),{status:'ACCEPTED',expectedRevision:r.revision,commandId:crypto.randomUUID(),sponsor:{accountId:i.venue_id,inquiryId:i.provider_message_id,requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:cents,...(above?{aboveThresholdApproved:true}:{})}});
    status.textContent='Confirmed. Personally communicate confirmation in Quo.';await refresh();
   }));list.append(row);
  }
  for(const b of view.batches){
   const row=node('div');row.append(node('p',b.accountId+' · '+b.periodStart+' · '+b.count+' rides · $'+(b.totalCents/100).toFixed(2)+' · '+b.state));
   const act=async(action,extra={})=>{const v=await request(path,{action,accountId:b.accountId,...(action==='probe'?{}:{periodStart:b.periodStart}),...extra});status.textContent=v.status;await refresh()};
   row.append(button('Verify Square read access',()=>act('probe')));
   if(!b.invoiceId)row.append(button('Sync / draft',()=>act('sync')));
   if(b.state==='draft'||b.state==='publish_pending')row.append(button('Publish reviewed invoice',()=>confirm('Publish this exact invoice for manual sharing? No automatic charge or message.')&&act('publish',{invoiceId:b.invoiceId,expectedVersion:b.invoiceVersion,totalCents:b.totalCents,explicitPublish:true})));
   if(b.invoiceId&&['outstanding','partial','paid','review'].includes(b.state))row.append(button('Reconcile',()=>act('reconcile')));
   list.append(row);
  }
  if(!view.inquiries.length&&!view.batches.length)list.append(node('p','No venue inquiries or receivables.'));
 };
 panel.insertBefore(button('Refresh',refresh),status);
 panel.addEventListener('toggle',()=>{if(panel.open)refresh().catch(()=>{status.textContent='Venue billing unavailable.'})});
 document.body.append(panel);
}
export const venueOwnerPanelScript=()=>'<script>('+mountVenueOwnerPanel.toString()+')();</script>';
