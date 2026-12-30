// Durable private weekly provider outbox. Uses the same coordinator SQLite storage.
// All external calls are outside transactions; persist the exact operation first.
// This module is intentionally not mounted until production routes/permissions,
// scheduler, event verification and authorized operator UI are accepted.
import {venueBatch,venueWeek,centralServiceDate} from './venue-billing.mjs';
const rows=(sql,q,...a)=>sql.exec(q,...a).toArray();
const allowedActor=a=>a?.role==='owner'&&typeof a.id==='string'&&a.id.trim().length>0;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const validTime=v=>Number.isSafeInteger(v)&&v>=0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const retryMs=30*60*1000;
const fail=()=>{throw Error('Venue outbox requires review')};
export class VenueInvoiceOutbox{
 constructor({storage,receivables,provider,clock=Date.now}={}){
  if(!storage?.sql||typeof storage.transactionSync!=='function'||typeof receivables?.freeze!=='function'||typeof provider?.createOrder!=='function'||typeof provider.appendOrder!=='function'||typeof provider.createDraft!=='function')return fail();
  this.storage=storage;this.sql=storage.sql;this.receivables=receivables;this.provider=provider;this.clock=clock;this.running=new Set();
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_invoice_outbox (account_id TEXT NOT NULL, period_start TEXT NOT NULL, state TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(account_id,period_start))');
 }
 #get(a,p){
  const r=rows(this.sql,'SELECT record FROM venue_invoice_outbox WHERE account_id=? AND period_start=?',a,p)[0];return r?JSON.parse(r.record):null;
 }
 #put(record){
  this.sql.exec('INSERT INTO venue_invoice_outbox VALUES (?,?,?,?) ON CONFLICT(account_id,period_start) DO UPDATE SET state=excluded.state,record=excluded.record',record.accountId,record.periodStart,record.state,JSON.stringify(record));
 }
 #plan(a,p){
  const r=rows(this.sql,"SELECT record FROM venue_receivables WHERE account_id=? AND period_start=? AND state IN ('unbilled','frozen') ORDER BY booking_id",a,p).map(x=>JSON.parse(x.record));
  return r.length?venueBatch({accountId:a,periodStart:p,receivables:r}):null;
 }
 read(actor,a,p){
  if(!allowedActor(actor)||!id(a)||venueWeek(p).start!==p)return null;
  const r=this.#get(a,p),plan=this.#plan(a,p);
  if(!r&&!plan)return null;
  return {accountId:a,periodStart:p,totalCents:plan?.totalCents??0,count:plan?.lines.length??0,state:r?.state??'unbilled',orderId:r?.orderId??null,invoiceId:r?.invoiceId??null,invoiceVersion:r?.invoiceVersion??null,pendingSync:!!r?.pending,reviewRequired:r?.state==='review'};
 }
 async #perform(r,customerId,terms){
  const p=r.pending,authorization={verified:true,accountId:r.accountId,customerId};
  if(!p||r.customerId!==customerId)return fail();
  if(p.kind==='create')return this.provider.createOrder({plan:p.plan,customerId,authorization});
  if(p.kind==='append')return this.provider.appendOrder({orderId:r.orderId,previousPlan:p.previousPlan,nextPlan:p.plan,customerId,authorization:{...authorization,invoiceLinked:false,frozen:false}});
  if(p.kind==='draft'){
   if(!terms||!same(p.terms,terms))return fail();
   return this.provider.createDraft({plan:p.plan,customerId,orderId:r.orderId,dueDate:p.terms.dueDate,authorization:{...p.terms,...authorization,frozen:true}});
  }
  return fail();
 }
 // Owner-protected or authorized internal worker invocation only; callers must
 // construct customerId and terms from private account configuration, not HTTP.
 async sync({actor,accountId,customerId,periodStart,close=false,terms}={}){
  if(!allowedActor(actor)||!id(accountId)||typeof customerId!=='string'||!customerId.trim()||venueWeek(periodStart).start!==periodStart)return fail();
  if(terms!==undefined){
   if(!terms||typeof terms!=='object'||Object.keys(terms).sort().join(',')!=='acceptedPaymentMethods,deliveryMethod,dueDate,termsConfirmed')return fail();
   const {termsConfirmed,deliveryMethod,dueDate,acceptedPaymentMethods}=terms;
   terms={termsConfirmed,deliveryMethod,dueDate,acceptedPaymentMethods};
  }
  const key=accountId+'|'+periodStart,now=this.clock();
  if(!validTime(now)||close&&centralServiceDate(now)<venueWeek(periodStart).close)return fail();
  if(this.running.has(key))return {status:'busy'};
  this.running.add(key);
  try{
   let r=this.storage.transactionSync(()=>{
    const old=this.#get(accountId,periodStart),p=this.#plan(accountId,periodStart);
    if(!p)return null;
    if(old&&old.customerId!==customerId)return fail();
    const v=old??{accountId,periodStart,customerId,state:'unbilled',orderId:null,syncedPlan:null,invoiceId:null,pending:null};
    if(v.state==='review'||v.invoiceId)return v;
    if(v.pending){
     if(now-v.pending.preparedAt>retryMs||now<v.pending.preparedAt){v.state='review';this.#put(v);}
     return v;
    }
    if(!v.orderId)v.pending={kind:'create',plan:p,preparedAt:now};
    else if(!same(v.syncedPlan,p))v.pending={kind:'append',previousPlan:v.syncedPlan,plan:p,preparedAt:now};
    if(v.pending){v.state='sync_pending';this.#put(v);}
    return v;
   });
   if(!r)return {status:'empty'};
   if(r.state==='review'||r.invoiceId)return {status:r.state};
   if(r.pending?.kind!=='draft'&&r.pending){
    const result=await this.#perform(r,customerId);
    r=this.storage.transactionSync(()=>{
     const v=this.#get(accountId,periodStart);
     if(!v||!same(v.pending,r.pending)||typeof result?.id!=='string'||(v.orderId&&v.orderId!==result.id))return fail();
     v.orderId=result.id;v.syncedPlan=v.pending.plan;v.pending=null;v.state='order_open';this.#put(v);return v;
    });
   }
   if(!close)return {status:r.state};
   if(terms?.termsConfirmed!==true||terms.deliveryMethod!=='SHARE_MANUALLY'||typeof terms.dueDate!=='string'||!terms.acceptedPaymentMethods)return {status:'terms_pending'};
   // If local lines arrived while the provider call was in flight, sync them
   // before freezing. Never mutate the linked order or create another invoice.
   if(!r.pending&&!same(r.syncedPlan,this.#plan(accountId,periodStart)))return {status:'sync_pending'};
   const frozen=r.pending?.kind==='draft'?r.pending.plan:this.receivables.freeze({actor,accountId,periodStart,now});
   if(!frozen||!same(r.syncedPlan,frozen)){
    this.storage.transactionSync(()=>{const v=this.#get(accountId,periodStart);v.state='review';this.#put(v)});return {status:'review'};
   }
   // This persists an exact draft request before any provider mutation.
   r=this.storage.transactionSync(()=>{
    const v=this.#get(accountId,periodStart);
    if(v.invoiceId||v.state==='review')return v;
    if(!v.pending){v.pending={kind:'draft',plan:frozen,terms,preparedAt:now};v.state='draft_pending';this.#put(v);}
    else if(v.pending.kind!=='draft'||!same(v.pending.plan,frozen)||!same(v.pending.terms,terms))return fail();
    return v;
   });
   if(r.invoiceId||r.state==='review')return {status:r.state};
   const invoice=await this.#perform(r,customerId,terms);
   return this.storage.transactionSync(()=>{
    const v=this.#get(accountId,periodStart);
    if(!same(v.pending,r.pending)||typeof invoice?.id!=='string'||invoice.status!=='DRAFT'||!Number.isSafeInteger(invoice.version))return fail();
    v.invoiceId=invoice.id;v.invoiceVersion=invoice.version;v.state='draft';v.pending=null;this.#put(v);
    return {status:'draft',invoiceId:v.invoiceId,version:v.invoiceVersion};
   });
  }catch{return {status:'review_pending'}}finally{this.running.delete(key);}
 }
}
