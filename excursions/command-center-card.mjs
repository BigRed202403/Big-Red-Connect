// Isolated Command Center card. No network calls or automatic audio activation.
// Host supplies authenticated view, explicit command handler, and user-armed tone callback.
const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
const clock=ms=>{const n=Math.max(0,Math.floor(ms/1000));return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':')};
export function excursionCardModel(view,nowMs,{operationalTiming=false}={}){
 const active=view.status==='active';
 const remainingMs=active?Math.max(0,view.durationMinutes*60000-view.elapsedMs):view.status==='awaiting_payment'?Math.max(0,view.holdExpiresMs-nowMs):null;
 const fare=view.receipt||view.accrued||view.estimate;
 let actions={requested:['approve','cancel'],awaiting_payment:['confirm','cancel'],confirmed:['start','cancel'],active:['extend','finish'],awaiting_balance:['settle']}[view.status]||[];
 if(operationalTiming&&view.status==='confirmed'){
  const arrived=Number.isSafeInteger(view.driverPresentMs);
  actions=arrived?['cancel',...(nowMs>=Math.max(view.pickupMs,view.driverPresentMs)?['start']:[]),...(nowMs>=Math.max(view.pickupMs,view.driverPresentMs)+15*60000?['no_show']:[])]:['arrive','cancel'];
 }
 return {id:view.id,revision:view.revision,status:view.status,title:view.itinerary.venueLabel?view.itinerary.venueLabel+' — '+view.itinerary.description:view.itinerary.description,elapsed:clock(view.elapsedMs),remaining:remainingMs===null?'—':clock(remainingMs),estimated:money(view.estimate.totalCents),paid:money(view.paidCents),current:money(fare.totalCents),balance:money(fare.balanceCents),remainingMs,actions};
}
export function createHoldAlertTracker(){
 const seen=new Map();
 return (view,nowMs)=>{
  if(view.status!=='awaiting_payment'||!Number.isFinite(view.holdExpiresMs))return null;
  const key=view.id+':'+view.holdExpiresMs,remaining=view.holdExpiresMs-nowMs;
  const stage=remaining<=0?0:remaining<=300000?5:remaining<=900000?15:null;
  if(stage===null)return null;
  const previous=seen.get(key);
  if(previous!==undefined&&previous<=stage)return null;
  seen.set(key,stage);return stage;
 };
}
export function renderExcursionCard(container,view,{nowMs=Date.now(),onCommand,enabledActions=[],operationalTiming=false,hideDisabledActions=false}={}){
 const model=excursionCardModel(view,nowMs,{operationalTiming}),doc=container.ownerDocument;
 const section=doc.createElement('section');section.className='brc-excursion-card';
 const heading=doc.createElement('h3');heading.textContent=model.title;section.append(heading);
 const status=doc.createElement('p');status.textContent=model.status.replaceAll('_',' ');section.append(status);
 const dl=doc.createElement('dl');
 for(const [label,value] of [['Elapsed time',model.elapsed],['Time remaining',model.remaining],['Estimated fare',model.estimated],['Reservation payment',model.paid],['Current fare',model.current],['Remaining balance',model.balance]]){
  const dt=doc.createElement('dt'),dd=doc.createElement('dd');dt.textContent=label;dd.textContent=value;dl.append(dt,dd);
 }
 section.append(dl);
 const labels={arrive:'Driver arrived',no_show:'Record no-show',approve:'Approve request',confirm:'Verify payment',start:'Start excursion',extend:'Extend excursion',finish:'End excursion',settle:'Verify balance',cancel:'Cancel reservation'};
 for(const action of model.actions){
  if(hideDisabledActions&&!enabledActions.includes(action))continue;
  const button=doc.createElement('button');button.type='button';button.textContent=labels[action];
  button.disabled=typeof onCommand!=='function'||!enabledActions.includes(action);
  button.addEventListener('click',()=>onCommand({id:model.id,expectedRevision:model.revision,action}));
  section.append(button);
 }
 container.replaceChildren(section);return model;
}
