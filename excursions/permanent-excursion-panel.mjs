// Shared permanent-app mount. No network call until explicitly mounted;
// a disabled/unavailable server route leaves the existing screen unchanged.
import {renderExcursionCard} from './command-center-card.mjs';
const currency=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
const get=async(path,fetcher)=>{const r=await fetcher(path,{credentials:'same-origin',cache:'no-store',redirect:'error'});if(!r.ok)return null;const v=await r.json();return Array.isArray(v?.bookings)&&Number.isSafeInteger(v.serverNowMs)?v:null};
export function mountDriverExcursions(container,{fetcher=fetch}={}){
 let running=false,disposed=false,enabled=false,interval=null;
 const doc=container.ownerDocument;
 async function refresh(){
  if(running||disposed)return;running=true;
  try{
   const board=await get('/secure-admin/excursions/board',fetcher);
   if(!board||disposed){container.hidden=true;return}
   container.hidden=false;enabled=true;
   const heading=doc.createElement('h2');heading.textContent='Private excursions';
   const nodes=[heading];
   if(!board.bookings.length){const p=doc.createElement('p');p.textContent='No active excursion bookings.';nodes.push(p)}
   for(const view of board.bookings){
    const card=doc.createElement('div');renderExcursionCard(card,view,{nowMs:board.serverNowMs,operationalTiming:true,enabledActions:['arrive','start','finish','no_show'],onCommand:async command=>{
     if(disposed)return;
     const buttons=Array.from(card.querySelectorAll('button'));for(const b of buttons)b.disabled=true;
     try{
      const r=await fetcher('/secure-admin/excursions/timing',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',redirect:'error',body:JSON.stringify({...command,commandId:crypto.randomUUID()})});
      if(!r.ok)throw Error();await refresh();
     }catch{const p=doc.createElement('p');p.textContent='Action could not be confirmed. Refresh status before retrying.';card.append(p)}
    }});nodes.push(card)
   }
   const refreshButton=doc.createElement('button');refreshButton.type='button';refreshButton.textContent='Refresh excursions';refreshButton.addEventListener('click',()=>refresh());nodes.push(refreshButton);
   container.replaceChildren(...nodes);
  }catch{container.hidden=true}finally{running=false}
 }
 refresh().finally(()=>{if(enabled&&!disposed)interval=setInterval(refresh,15000)});
 return ()=>{disposed=true;if(interval!==null)clearInterval(interval);container.hidden=true};
}
export function mountRiderExcursions(container,{fetcher=fetch}={}){
 let disposed=false;
 async function refresh(){
  try{
   const board=await get('/secure-rider/excursions',fetcher);
   if(disposed||!board?.bookings.length){container.hidden=true;return}
   const doc=container.ownerDocument,nodes=[],heading=doc.createElement('h2');heading.textContent='Private excursions';nodes.push(heading);
   for(const view of board.bookings){
    const section=doc.createElement('section'),title=doc.createElement('h3'),detail=doc.createElement('p');
    title.textContent=view.itinerary.description;const fare=view.receipt||view.accrued||view.estimate;
    detail.textContent=view.status.replaceAll('_',' ')+' · '+currency(fare.totalCents)+' · Remaining '+currency(fare.balanceCents);
    section.append(title,detail);nodes.push(section);
   }
   const button=doc.createElement('button');button.type='button';button.textContent='Refresh excursions';button.addEventListener('click',refresh);nodes.push(button);container.replaceChildren(...nodes);container.hidden=false;
  }catch{container.hidden=true}
 }
 refresh();return ()=>{disposed=true;container.hidden=true};
}
