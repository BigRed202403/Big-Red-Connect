// Read-only Admin Mode panel. Host mounts only after authenticated Admin session.
// No credentials in URLs, no persistent browser storage, no collection/refund buttons.
const money=n=>Number.isSafeInteger(n)&&n>=0?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100):'Unavailable';
const feeMoney=n=>Number.isSafeInteger(n)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100):'Unavailable';
const labels={not_due:'Not due',untracked:'Not tracked',refund_pending:'Refund pending',refunded:'Refunded',balance_due:'Balance due',reservation_due:'Reservation due',paid:'Paid',retained_payment:'Payment retained',deposit_received:'Deposit received',review_required:'Review required'};
const methods={square:'Square',cash:'Cash',cash_app:'Cash App',venmo:'Venmo',mixed:'Mixed methods'};
const metrics=[['Recorded receipts','recordedReceiptsCents'],['Recorded refunds','recordedRefundsCents'],['Refunds due','refundDueCents'],['Recorded outstanding balances','recordedOutstandingCents'],['Reservations due','reservationDueCents'],['Verified payments not yet applied','unappliedVerifiedCents']];
export function financePanelModel(page){
 if(!Array.isArray(page?.items)||page.items.length>100||!page.pageTotals||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.length>0&&page.nextCursor.length<=200))throw Error('Invalid financial page');
 const totals=metrics.map(([label,key])=>({label,value:money(page.pageTotals[key])}));
 if(Number.isSafeInteger(page.pageTotals.tipCents))totals.push({label:'Recorded tips',value:money(page.pageTotals.tipCents)});
 const feeCount=page.pageTotals.verifiedSquarePaymentCount,missing=page.pageTotals.missingFeeCount;
 totals.push({label:'Known Square processing fees',value:feeCount>missing?feeMoney(page.pageTotals.knownFeeCents):feeCount===0?'$0.00':'Unavailable'});
 totals.push({label:'Verified payments awaiting fee data',value:Number.isSafeInteger(missing)&&missing>=0?String(missing):'Unavailable'});
 const review=page.pageTotals.reviewCount;
 totals.push({label:'Records requiring review',value:Number.isSafeInteger(review)&&review>=0?String(review):'Unavailable'});
 const items=page.items.map(b=>({
  id:String(b.bookingId),kind:b.rideKind==='standard'?'Standard ride':'Hourly excursion',
  status:b.reviewRequired?'Review required':labels[b.status]??'Unknown status',
  reviewRequired:b.reviewRequired===true||b.status==='review_required',
  method:methods[b.paymentMethod]??'Not recorded',
  fare:money(b.finalFareCents),received:money(b.recordedReceiptsCents),refunded:money(b.recordedRefundsCents),
  ...(Number.isSafeInteger(b.tipCents)?{tip:money(b.tipCents)}:{}),
  refundDue:money(b.refundDueCents),outstanding:money(b.recordedOutstandingCents),reservationDue:money(b.reservationDueCents),
  unapplied:money(b.unappliedVerifiedCents),
  fees:b.verifiedSquarePaymentCount>b.missingFeeCount?feeMoney(b.knownFeeCents):b.verifiedSquarePaymentCount===0?'Not applicable':'Unavailable',
  missingFees:Number.isSafeInteger(b.missingFeeCount)?String(b.missingFeeCount):'Unavailable',
  issues:Array.isArray(b.issues)?b.issues.map(s=>String(s).replaceAll('_',' ')):[]
 }));
 return {totals,items,nextCursor:page.nextCursor};
}
export function mountAdminFinancePanel(container,{loadPage}={}){
 if(typeof loadPage!=='function')throw Error('Authenticated page loader required');
 const doc=container.ownerDocument;
 let generation=0,disposed=false,cursor='',history=[];
 const element=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
 const button=(label,fn)=>{const e=element('button',label);e.type='button';e.addEventListener('click',fn);return e};
 const base=()=>{const section=element('section',undefined,'brc-admin-finance');section.append(element('h2','Financial reconciliation'));return section};
 const show=(message,retry=false)=>{const section=base(),status=element('p',message);status.setAttribute('role','status');section.append(status);if(retry)section.append(button('Retry',()=>refresh()));container.replaceChildren(section)};
 const pair=(dl,label,value)=>dl.append(element('dt',label),element('dd',value));
 async function refresh(){
  if(disposed)return;
  const current=++generation;show('Loading financial records…');
  try{
   const model=financePanelModel(await loadPage({after:cursor,limit:25}));
   if(disposed||current!==generation)return;
   const section=base();
   section.append(element('p','Current page only. Recorded amounts are not bank deposits or accounting revenue. Fee totals include only provider-reported snapshots; missing fees are not zero. Review uncertain payments before collecting.'));
   const totals=element('dl',undefined,'brc-finance-totals');
   for(const t of model.totals)pair(totals,t.label,t.value);
   section.append(totals);
   if(!model.items.length)section.append(element('p','No financial records on this page.'));
   for(const item of model.items){
    const card=element('article',undefined,'brc-finance-record');
    card.append(element('h3',item.kind+' · '+item.id),element('p',item.status,item.reviewRequired?'brc-finance-review':''));
    const dl=element('dl');
    for(const [label,value] of [['Payment method',item.method],['Final fare',item.fare],['Recorded receipts',item.received],['Recorded refunds',item.refunded],['Refund due',item.refundDue],['Recorded outstanding',item.outstanding],['Reservation due',item.reservationDue],['Verified unapplied',item.unapplied],['Known Square fees',item.fees],['Payments awaiting fee data',item.missingFees]])pair(dl,label,value);
    if(item.tip!==undefined)pair(dl,'Recorded tips',item.tip);
    card.append(dl);
    if(item.reviewRequired){card.append(element('p','Review before collecting or refunding.'));const ul=element('ul');for(const issue of item.issues)ul.append(element('li',issue));card.append(ul)}
    section.append(card);
   }
   const nav=element('nav',undefined,'brc-finance-navigation');nav.setAttribute('aria-label','Financial pages');
   const prev=button('Previous',()=>{if(history.length){cursor=history.pop();refresh()}});prev.disabled=!history.length;
   const next=button('Next',()=>{if(model.nextCursor&&model.nextCursor!==cursor){history.push(cursor);cursor=model.nextCursor;refresh()}});next.disabled=!model.nextCursor||model.nextCursor===cursor;
   nav.append(prev,button('Refresh',()=>refresh()),next);section.append(nav);
   container.replaceChildren(section);
  }catch{if(!disposed&&current===generation)show('Financial records unavailable. No payment action was taken.',true)}
 }
 const ready=refresh();
 return {ready,refresh,dispose(){disposed=true;generation++;container.replaceChildren()}};
}

