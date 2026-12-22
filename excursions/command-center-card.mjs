// Isolated Command Center card. No network calls or automatic audio activation.
// Host supplies authenticated view, explicit command handler, and user-armed tone callback.
import {POLICY} from './domain.mjs';
const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
const clock=ms=>{const n=Math.max(0,Math.floor(ms/1000));return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':')};
export function excursionCardModel(view,nowMs,{operationalTiming=false}={}){
 const expiredHold=view.status==='awaiting_payment'&&Number.isSafeInteger(view.holdExpiresMs)&&nowMs>=view.holdExpiresMs;
 const active=view.status==='active';
 const remainingMs=active?Math.max(0,view.durationMinutes*60000-view.elapsedMs):view.status==='awaiting_payment'?Math.max(0,view.holdExpiresMs-nowMs):null;
 const fare=view.receipt||view.accrued||view.estimate;
 let actions={requested:['approve','cancel'],awaiting_payment:['confirm','cancel'],confirmed:['start','cancel'],active:['extend','finish'],awaiting_balance:['settle']}[view.status]||[];
 if(operationalTiming&&view.status==='confirmed'){
  const arrived=Number.isSafeInteger(view.driverPresentMs);
  actions=arrived?['cancel',...(nowMs>=Math.max(view.pickupMs,view.driverPresentMs)?['start']:[]),...(nowMs>=Math.max(view.pickupMs,view.driverPresentMs)+15*60000?['no_show']:[])]:['arrive','cancel'];
 }
 if(expiredHold)actions=['cancel'];
 return {id:view.id,revision:view.revision,status:expiredHold?'expired':view.status,title:view.itinerary.venueLabel?view.itinerary.venueLabel+' — '+view.itinerary.description:view.itinerary.description,elapsed:clock(view.elapsedMs),remaining:remainingMs===null?'—':clock(remainingMs),estimated:money(view.estimate.totalCents),paid:money(view.paidCents),current:money(fare.totalCents),balance:money(fare.balanceCents),remainingMs,actions};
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
export function renderExcursionCard(container,view,{nowMs=Date.now(),onCommand,enabledActions=[],operationalTiming=false,hideDisabledActions=false,compact=false}={}){
 const model=excursionCardModel(view,nowMs,{operationalTiming}),doc=container.ownerDocument;
 const section=doc.createElement('section');section.className='brc-excursion-card';
 const heading=doc.createElement('h3');heading.textContent=compact?(view.itinerary.description.split(' · Event: ')[0].split(' · Stop ')[0]||model.title):model.title;section.append(heading);
 const status=doc.createElement('p');status.textContent=compact?({requested:'Awaiting approval',awaiting_payment:'Awaiting deposit',expired:'Reservation hold expired',confirmed:'Confirmed',active:'In progress',awaiting_balance:'Balance due'}[model.status]||model.status.replaceAll('_',' ')):model.status.replaceAll('_',' ');status.className='brc-excursion-state';section.append(status);
 const dl=doc.createElement('dl');
 const rows=compact&&model.status==='requested'?[['Estimated fare',model.estimated],['Deposit due',money(Math.max(0,POLICY.reservationCents-view.paidCents))],['After deposit',money(Math.max(0,view.estimate.totalCents-POLICY.reservationCents))]]:
 compact&&model.status==='awaiting_payment'?[['Hold remaining',model.remaining],['Estimated fare',model.estimated],['Deposit due',money(Math.max(0,POLICY.reservationCents-view.paidCents))]]:
 compact&&model.status==='expired'?[['Estimated fare',model.estimated],['Deposit due now',money(0)],['Payment received',model.paid]]:
 compact&&model.status==='cancelled'?[['Original estimated fare',model.estimated],['Payment recorded',model.paid],...(view.paymentReviewRequired===false?[['Amount due now',money(0)]]:[['Payment status','Review required']]),...(view.refundDueCents>0?[['Refund pending',money(view.refundDueCents)]]:[])]: 
 compact&&model.status==='completed'?[['Final fare',model.current],['Payment recorded',model.paid],['Final balance',model.balance]]:
 compact&&model.status==='confirmed'?[['Estimated fare',model.estimated],['Deposit paid',model.paid],['Remaining balance',model.balance]]:
 [...(!compact||model.status==='active'?[['Elapsed time',model.elapsed],['Time remaining',model.remaining]]:[]),['Estimated fare',model.estimated],['Reservation payment',model.paid],['Current fare',model.current],['Remaining balance',model.balance]];
 for(const [label,value] of rows){
  const dt=doc.createElement('dt'),dd=doc.createElement('dd');dt.textContent=label;dd.textContent=value;
  if(compact){const field=doc.createElement('div');field.append(dt,dd);dl.append(field)}else dl.append(dt,dd);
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
