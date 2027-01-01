// Private coordinator-only venue receivable primitives. No HTTP route, public data,
// default payer override, or production activation is provided by this module.
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const owner=a=>a?.role==='owner'&&typeof a.id==='string'&&a.id.length>0&&a.id.length<=200&&!/[\u0000-\u001f\u007f]/.test(a.id);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const timestamp=v=>Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
const fail=()=>{throw Error('Venue billing requires review')};
const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
export function centralServiceDate(ms){
 if(!timestamp(ms))return fail();
 const p=Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
function dateMs(date){
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return fail();
 const ms=Date.parse(date+'T00:00:00Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==date)return fail();
 return ms;
}
const dateAt=ms=>new Date(ms).toISOString().slice(0,10);
const day=86400000;
export function venueWeek(date){
 const ms=dateMs(date),start=ms-((new Date(ms).getUTCDay()+6)%7)*day;
 return Object.freeze({start:dateAt(start),end:dateAt(start+6*day),close:dateAt(start+7*day)});
}
// The authorized recipient address remains in the encrypted registry. Persist only
// its normalized digest in weekly invoice terms and compare provider snapshots.
export async function venueEmailHash(value){
 if(typeof value!=='string'||value.length>254||value.trim()!==value||!/^\S+@[^\s@]+\.[^\s@]+$/.test(value))return null;
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value.toLowerCase()));
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}
export const validVenueEmailHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function autoVenueSendWindow(periodStart,now){
 const week=venueWeek(periodStart);
 return week.start===periodStart&&centralServiceDate(now)===week.close&&Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',hourCycle:'h23'}).format(new Date(now)))>=9;
}
// The caller supplies only private account configuration after owner-authorized
// requester review, rather than sourcing payer identity from phone or text.
export function approveVenuePayer({actor,booking,revision,account,requesterVerified,sponsorshipConfirmed,reviewedFareCents,now}={}){
 if(!owner(actor)||!id(booking?.id)||booking.status!=='REQUESTED'||!positive(revision)||!id(account?.id)||account.active!==true||requesterVerified!==true||sponsorshipConfirmed!==true||!positive(reviewedFareCents)||!timestamp(now)||typeof booking.pricing?.estimate!=='number'||Math.abs(booking.pricing.estimate*100-reviewedFareCents)>0.000001||booking.metadata?.paymentPreference)return fail();
 return Object.freeze({bookingId:booking.id,accountId:account.id,approvedRevision:revision,fareCents:reviewedFareCents,approvedAt:now,approvedBy:actor.id});
}
// Server-derived actual service start, not quote time, completion time, client
// timestamp, or scheduled time. A trip crossing midnight belongs to its start date.
export function venueReceivable({actor,approval,before,after,completionRevision,serviceStartMs,completedAt,financialEvidenceClear}={}){
 if(!owner(actor)||!approval||!id(approval.accountId)||!id(approval.bookingId)||approval.bookingId!==before?.id||before.id!==after?.id||before.status!=='PICKED_UP'||after.status!=='COMPLETED'||!positive(approval.fareCents)||!positive(approval.approvedRevision)||!positive(completionRevision)||completionRevision<=approval.approvedRevision||!timestamp(serviceStartMs)||!timestamp(completedAt)||serviceStartMs>completedAt||serviceStartMs<approval.approvedAt||financialEvidenceClear!==true)return fail();
 const b=after.canonical;
 if(b?.kind!=='standard'||b.id!==after.id||b.status!=='completed'||b.payerKind!=='venue'||b.paymentMethod!==undefined||b.paymentStatus!=='venue_balance_due'||b.paidCents!==0||b.finalFare?.totalCents!==approval.fareCents||b.fareCents!==approval.fareCents||b.finalFare?.surchargeCents!==0)return fail();
 const serviceDate=centralServiceDate(serviceStartMs);
 return Object.freeze({bookingId:after.id,accountId:approval.accountId,serviceDate,periodStart:venueWeek(serviceDate).start,fareCents:approval.fareCents,completionRevision,completedAt,verifiedBy:actor.id});
}
const rows=(sql,q,...args)=>sql.exec(q,...args).toArray();
// Uses the existing BookingCoordinator's private SQLite storage. initialize()
// is called alongside its schema; journal() MUST be called inside the same
// outer transaction as the authoritative booking completion, never after it.
export class VenueReceivableStore{
 constructor(storage){
  if(!storage?.sql||typeof storage.transactionSync!=='function')return fail();
  this.storage=storage;this.sql=storage.sql;
 }
 initialize(){
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_receivables (booking_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, period_start TEXT NOT NULL, record TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN (\'unbilled\',\'frozen\',\'review\')))');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_inquiry_links (inquiry_id TEXT PRIMARY KEY, booking_id TEXT UNIQUE NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_fare_amendment_inquiries (inquiry_id TEXT PRIMARY KEY, booking_id TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_invoice_payment_refs (reference TEXT PRIMARY KEY, invoice_id TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_invoice_allocations (booking_id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, state TEXT NOT NULL, allocated_cents INTEGER NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_payer_approvals (booking_id TEXT PRIMARY KEY, approval TEXT NOT NULL, service_start_ms INTEGER)');
  this.sql.exec('CREATE INDEX IF NOT EXISTS venue_receivables_period ON venue_receivables(account_id,period_start,state)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_billing_batches (account_id TEXT NOT NULL, period_start TEXT NOT NULL, plan TEXT NOT NULL, PRIMARY KEY(account_id,period_start))');
 }
 approval(bookingId){
  const row=rows(this.sql,'SELECT approval,service_start_ms FROM venue_payer_approvals WHERE booking_id=?',bookingId)[0];
  return row?{approval:JSON.parse(row.approval),serviceStartMs:row.service_start_ms}:null;
 }
 recordApproval(approval,inquiryId){
  if(inquiryId!==undefined){if(!/^(?:AC[A-Za-z0-9_-]{1,126}|MANUAL-[a-f0-9]{64})$/.test(inquiryId))return fail();
   if(rows(this.sql,'SELECT booking_id FROM venue_fare_amendment_inquiries WHERE inquiry_id=?',inquiryId).length)return fail();
   this.sql.exec('INSERT INTO venue_inquiry_links VALUES (?,?)',inquiryId,approval.bookingId);
  }
  if(!id(approval?.bookingId)||this.approval(approval.bookingId))return fail();
  this.sql.exec('INSERT INTO venue_payer_approvals (booking_id,approval) VALUES (?,?)',approval.bookingId,JSON.stringify(approval));
 }
 markPickup(bookingId,ms){
  const row=this.approval(bookingId);
  if(!row||row.serviceStartMs!==null||!timestamp(ms)||ms<row.approval.approvedAt)return fail();
  this.sql.exec('UPDATE venue_payer_approvals SET service_start_ms=? WHERE booking_id=?',ms,bookingId);
 }
 journal(input){
  return this.#insertReceivable(venueReceivable(input));
 }
 journalReconciled({actor,approval,before,after,completionRevision,serviceDate,reconciledAt,financialEvidenceClear}){
  const b=after?.canonical;
  if(!owner(actor)||!approval||!id(approval.accountId)||approval.bookingId!==before?.id||before.id!==after?.id||before.status!=='REQUESTED'||before.source!=='MANUAL'||before.type!=='ASAP'||before.metadata?.venueSponsorshipRequired!==true||after.status!=='COMPLETED'||!positive(approval.fareCents)||!positive(approval.approvedRevision)||!positive(completionRevision)||completionRevision<=approval.approvedRevision||!timestamp(reconciledAt)||serviceDate!==centralServiceDate(reconciledAt)||serviceDate!==centralServiceDate(Date.parse(before.createdAt))||financialEvidenceClear!==true||b?.kind!=='standard'||b.id!==after.id||b.status!=='completed'||b.payerKind!=='venue'||b.paymentMethod!==undefined||b.paymentStatus!=='venue_balance_due'||b.paidCents!==0||b.finalFare?.totalCents!==approval.fareCents||b.fareCents!==approval.fareCents||b.finalFare?.surchargeCents!==0||b.historicalCompletion?.serviceDate!==serviceDate||b.historicalCompletion?.reconciledAt!==reconciledAt||b.historicalCompletion?.verifiedBy!==actor.id)return fail();
  return this.#insertReceivable({bookingId:after.id,accountId:approval.accountId,serviceDate,periodStart:venueWeek(serviceDate).start,fareCents:approval.fareCents,completionRevision,reconciledAt,verifiedBy:actor.id,historicalCompletion:true});
 }
 #insertReceivable(r){
  const record=JSON.stringify(r);
  const existing=rows(this.sql,'SELECT record,state FROM venue_receivables WHERE booking_id=?',r.bookingId)[0];
  if(existing){if(existing.record!==record)return fail();return {status:existing.state,replayed:true};}
  const frozen=rows(this.sql,'SELECT account_id FROM venue_billing_batches WHERE account_id=? AND period_start=?',r.accountId,r.periodStart)[0];
  const state=frozen?'review':'unbilled';
  this.sql.exec('INSERT INTO venue_receivables VALUES (?,?,?,?,?)',r.bookingId,r.accountId,r.periodStart,record,state);
  return {status:state,replayed:false};
 }
 freeze({actor,accountId,periodStart,now}={}){
  if(!owner(actor)||!id(accountId)||!timestamp(now))return fail();
  const week=venueWeek(periodStart);
  if(week.start!==periodStart||centralServiceDate(now)<week.close)return fail();
  return this.storage.transactionSync(()=>{
   const old=rows(this.sql,'SELECT plan FROM venue_billing_batches WHERE account_id=? AND period_start=?',accountId,periodStart)[0];
   if(old)return JSON.parse(old.plan);
   const incoming=rows(this.sql,"SELECT record FROM venue_receivables WHERE account_id=? AND period_start=? AND state='unbilled' ORDER BY booking_id",accountId,periodStart).map(x=>JSON.parse(x.record));
   if(!incoming.length)return null;
   const plan=venueBatch({accountId,periodStart,receivables:incoming});
   this.sql.exec('INSERT INTO venue_billing_batches VALUES (?,?,?)',accountId,periodStart,JSON.stringify(plan));
   this.sql.exec("UPDATE venue_receivables SET state='frozen' WHERE account_id=? AND period_start=? AND state='unbilled'",accountId,periodStart);
   return plan;
  });
 }
}
export function venueBatch({accountId,periodStart,receivables}={}){
 const week=venueWeek(periodStart);
 if(!id(accountId)||week.start!==periodStart||!Array.isArray(receivables)||receivables.length<1||receivables.length>500)return fail();
 const seen=new Set();let totalCents=0;
 const lines=receivables.map(r=>{
  if(!id(r?.bookingId)||seen.has(r.bookingId)||r.accountId!==accountId||r.periodStart!==periodStart||venueWeek(r.serviceDate).start!==periodStart||!positive(r.fareCents)||!positive(r.completionRevision))return fail();
  seen.add(r.bookingId);totalCents+=r.fareCents;
  if(!positive(totalCents))return fail();
  return {bookingId:r.bookingId,serviceDate:r.serviceDate,fareCents:r.fareCents,completionRevision:r.completionRevision};
 }).sort((a,b)=>a.bookingId<b.bookingId?-1:a.bookingId>b.bookingId?1:0);
 return {accountId,periodStart,periodEnd:week.end,totalCents,lines};
}
export async function venueIdempotencyKey(kind,...parts){
 if(!['order','append','invoice','publish','line','period'].includes(kind)||!parts.length)return fail();
 const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['brc-venue-billing-v1',kind,...parts])));
 // Square Orders supports 45-character keys; line UID is limited to 60.
 return 'brcv-'+Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('').slice(0,40);
}

// Production mapping is private, deny-by-default, and contains only active account aliases.
// Owner review remains necessary on every ride. Terms are not inferred from caller ID.
export function configuredVenueAccount(env,accountId){
 if(env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_VENUE_BILLING_ENABLED!=='true'||!id(accountId))return null;
 try{
  const v=JSON.parse(env.EXCURSION_VENUE_ACCOUNTS||'null');
  const a=Object.hasOwn(v??{},accountId)?v[accountId]:null;
  return a?.active===true&&typeof a.customerId==='string'&&a.customerId.trim()===a.customerId&&a.customerId.length>0?{id:accountId,active:true}:null;
 }catch{return null;}
}
export function noVenueTenderEvidence(sql,bookingId){
 // Every listed table already belongs to the canonical payment coordinator.
 const tables=['charge_intents','hosted_checkout_intents','hosted_balance_intents','shared_square_checkouts','shared_payment_receipts','shared_payment_refunds','shared_refund_attempts','alternate_payment_approvals','reservation_payment_dispositions','standard_payment_settlements','payment_references','refund_queue'];
 return tables.every(t=>!rows(sql,'SELECT booking_id FROM '+t+' WHERE booking_id=? LIMIT 1',bookingId).length);
}

// Owner-only payment presentation uses the venue journal, not the passenger
// shared-payment ledger. This function never mutates state or contacts Square.
// A paid venue allocation is a provider-reconciled venue balance, not rider tender.
export function venuePaymentReview(sql,bookingId){
 const row=rows(sql,'SELECT revision,record FROM booking_state WHERE id=?',bookingId)[0];
 if(!row)return null;
 const b=JSON.parse(row.record);
 if(b.payerKind!=='venue')return null;
 const reasons=new Set(),note=s=>reasons.add(s);
 const arow=rows(sql,'SELECT approval FROM venue_payer_approvals WHERE booking_id=?',bookingId)[0];
 let approval=null;try{approval=arow?JSON.parse(arow.approval):null}catch{note('venue_approval_invalid')}
 if(b.kind!=='standard'||b.id!==bookingId||!positive(row.revision)||!positive(b.fareCents)||b.paidCents!==0||b.paymentMethod!==undefined||!noVenueTenderEvidence(sql,bookingId))note('venue_booking_or_tender_mismatch');
 if(!approval||approval.bookingId!==bookingId||!id(approval.accountId)||approval.fareCents!==b.fareCents)note('venue_approval_mismatch');
 const jr=rows(sql,'SELECT account_id,period_start,record,state FROM venue_receivables WHERE booking_id=?',bookingId)[0];
 const allocation=rows(sql,'SELECT invoice_id,state,allocated_cents FROM venue_invoice_allocations WHERE booking_id=?',bookingId)[0];
 let journal=null,batch=null;
 try{if(jr)journal=JSON.parse(jr.record)}catch{note('venue_receivable_invalid')}
 if(jr){
  // The outbox is provisioned lazily by the existing invoice coordinator.
  // A first completed unbilled ride can legitimately precede that table.
  const hasOutbox=rows(sql,"SELECT name FROM sqlite_master WHERE type='table' AND name='venue_invoice_outbox'").length>0;
  const outbox=hasOutbox?rows(sql,'SELECT state,record FROM venue_invoice_outbox WHERE account_id=? AND period_start=?',jr.account_id,jr.period_start)[0]:null;
  try{if(outbox)batch={...JSON.parse(outbox.record),state:outbox.state}}catch{note('venue_invoice_invalid')}
  if(jr.state==='frozen'&&!batch)note('venue_invoice_missing');
 }
 let paid=false,venueState='pending_service',outstandingCents=0;
 if(b.status==='completed'){
  if(b.paymentStatus!=='venue_balance_due'||b.finalFare?.totalCents!==b.fareCents||b.finalFare?.surchargeCents!==0||!journal||jr.account_id!==approval?.accountId||journal.accountId!==jr.account_id||journal.bookingId!==bookingId||journal.periodStart!==jr.period_start||journal.fareCents!==b.fareCents||!['unbilled','frozen'].includes(jr.state))note('venue_receivable_mismatch');
  venueState=jr?.state==='frozen'?(batch?.state??'frozen'):'unbilled';
  outstandingCents=b.fareCents;
  if(batch?.state==='review'||jr?.state==='review')note('venue_invoice_review');
  if(allocation){
   if(!batch?.invoiceId||batch.invoiceId!==allocation.invoice_id||jr?.state!=='frozen'||!['paid','partial','outstanding','review'].includes(allocation.state))note('venue_allocation_mismatch');
   else if(allocation.state==='paid'){
    if(batch.state==='paid'&&allocation.allocated_cents===b.fareCents){paid=true;venueState='paid';outstandingCents=0}
    else note('venue_allocation_mismatch');
   }else if(allocation.state==='partial'){venueState='partial';outstandingCents=null}
   else if(allocation.state==='review')note('venue_invoice_review');
  }else if(batch?.state==='paid')note('venue_allocation_missing');
  if(batch?.state==='partial')outstandingCents=null;
 }else{
  if(jr||allocation||!['confirmed','active','cancelled'].includes(b.status))note('venue_service_state_mismatch');
  if(b.status==='cancelled')venueState='not_billable';
 }
 const reviewRequired=reasons.size>0;
 if(reviewRequired){paid=false;venueState='review';outstandingCents=null}
 return {bookingId,revision:row.revision,rideKind:'standard',rideStatus:b.status,payerKind:'venue',status:reviewRequired?'venue_review_required':paid?'venue_paid':b.status==='completed'?'venue_balance_due':'venue_not_due',paymentMethod:null,finalFareCents:b.status==='completed'?b.fareCents:null,receivedCents:0,refundedCents:0,reservationPaidCents:0,reservationDueCents:0,balanceDueCents:0,refundDueCents:0,tipCents:0,receiptAvailable:false,alternateApprovalAvailable:false,reviewRequired,issues:[...reasons],recordedReceiptsCents:0,recordedRefundsCents:0,recordedOutstandingCents:0,collectibleCents:0,unappliedSquareCents:0,receipts:[],venueBilling:{accountId:approval?.accountId??null,periodStart:jr?.period_start??null,status:venueState,approvedFareCents:approval?.fareCents??null,venueOutstandingCents:outstandingCents,venuePaid:paid}};
}
