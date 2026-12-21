import {validateHostedCheckout,safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
// Private staging ledger. An eligible booking and exclusive payment-channel
// claim must be established in the authoritative coordinator before prepare.
// It records verified receipts only; it cannot confirm or settle bookings.
const valid=(x,max=200)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
export class HostedCheckoutIntents {
 constructor(storage,{prepareGuard=()=>{},verifyGuard=()=>{},purpose='reservation',identityGuard=()=>{},environment='sandbox'}={}){
  if(!['sandbox','production'].includes(environment))throw Error('Invalid checkout environment');
  if(!['reservation','balance'].includes(purpose))throw Error('Invalid checkout purpose');
  this.purpose=purpose;this.table=purpose==='balance'?'hosted_balance_intents':'hosted_checkout_intents';this.closures=purpose==='balance'?'hosted_balance_closures':'hosted_checkout_closures';this.identityGuard=identityGuard;
  this.prepareGuard=prepareGuard;this.verifyGuard=verifyGuard;
  this.storage=storage;this.sql=storage.sql;this.environment=environment;
  this.sql.exec('CREATE TABLE IF NOT EXISTS hosted_checkout_environment (id INTEGER PRIMARY KEY CHECK(id=1), environment TEXT NOT NULL)');
  const previous=this.sql.exec('SELECT environment FROM hosted_checkout_environment WHERE id=1').toArray()[0];
  if(previous&&previous.environment!==environment)throw Error('Checkout environment mismatch');
  if(!previous){if(environment==='production'&&this.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('hosted_checkout_intents','hosted_balance_intents')").toArray().length)throw Error('Production requires a fresh checkout namespace');this.sql.exec('INSERT INTO hosted_checkout_environment VALUES (1,?)',environment)}
  this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.closures} (booking_id TEXT PRIMARY KEY,state TEXT NOT NULL)`);
  this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.table} (booking_id TEXT PRIMARY KEY, booking_reference TEXT NOT NULL UNIQUE, idempotency_key TEXT NOT NULL UNIQUE, intent TEXT NOT NULL, state TEXT NOT NULL, link_id TEXT UNIQUE, order_id TEXT UNIQUE, location_id TEXT, url TEXT, payment_id TEXT UNIQUE)`);
 }
 get(id){
  const r=this.sql.exec(`SELECT * FROM ${this.table} WHERE booking_id=?`,id).toArray()[0];
  return r?{intent:JSON.parse(r.intent),state:r.state,checkout:r.order_id?{linkId:r.link_id,orderId:r.order_id,locationId:r.location_id,url:r.url}:null,paymentReference:r.payment_id,closeState:this.sql.exec(`SELECT state FROM ${this.closures} WHERE booking_id=?`,id).toArray()[0]?.state??null}:null;
 }
 prepare(input,assertEligible=()=>{}){
  validateHostedCheckout(input,this.purpose);
  const {bookingId,bookingReference,idempotencyKey,purpose,amountCents,authorized}=input;
  const intent={bookingId,bookingReference,idempotencyKey,purpose,amountCents,authorized};
  return this.storage.transactionSync(()=>{
   this.prepareGuard(bookingId);assertEligible();
   const row=this.get(bookingId);
   if(row){if(JSON.stringify(row.intent)!==JSON.stringify(intent))throw Error('Existing checkout intent must be reconciled');return row}
   this.sql.exec(`INSERT INTO ${this.table}(booking_id,booking_reference,idempotency_key,intent,state) VALUES (?,?,?,?,'prepared')`,bookingId,bookingReference,idempotencyKey,JSON.stringify(intent));
   return this.get(bookingId);
  });
 }
 markSubmitted(id){
  return this.storage.transactionSync(()=>{
   const row=this.get(id);if(row?.state!=='prepared')throw Error('Checkout already submitted; reconcile first');
   this.sql.exec(`UPDATE ${this.table} SET state='submitted' WHERE booking_id=?`,id);return row.intent;
  });
 }
 markCreated(id,checkout){
  const {linkId,orderId,locationId,url}=checkout||{};
  const safe=safeHostedCheckoutLink(url,this.environment);
  if(!valid(linkId)||!valid(orderId,192)||!valid(locationId)||!safe)throw Error('Invalid checkout result');
  return this.storage.transactionSync(()=>{
   const row=this.get(id);if(['created','verified'].includes(row?.state)&&JSON.stringify(row.checkout)===JSON.stringify({linkId,orderId,locationId,url}))return row;
   if(row?.state!=='submitted')throw Error('Checkout not awaiting creation');
   this.identityGuard({linkId,orderId});
   this.sql.exec(`UPDATE ${this.table} SET state='created',link_id=?,order_id=?,location_id=?,url=? WHERE booking_id=?`,linkId,orderId,locationId,url,id);
   return this.get(id);
  });
 }
 markVerified(id,p){
  return this.storage.transactionSync(()=>{
   const row=this.get(id);
   if(!row||!['created','verified'].includes(row.state)||p?.verified!==true||p.method!=='square'||p.amountCents!==row.intent.amountCents||p.orderId!==row.checkout.orderId||p.linkId!==row.checkout.linkId||p.locationId!==row.checkout.locationId||!valid(p.reference))throw Error('Payment not verified for checkout');
   if(row.state==='verified'&&row.paymentReference!==p.reference)throw Error('Conflicting checkout payment');
   if(row.state!=='verified')this.verifyGuard(p.reference);
   this.sql.exec(`UPDATE ${this.table} SET state='verified',payment_id=? WHERE booking_id=?`,p.reference,id);
   return this.get(id);
  });
 }
 // Durable deletion claim; ambiguous operations are never repeated blindly.
 markClosing(id,assertEligible){
  if(typeof assertEligible!=='function')throw Error('Trusted closure eligibility required');
  return this.storage.transactionSync(()=>{
   assertEligible();const row=this.get(id);
   if(row?.state!=='created'||row.closeState)throw Error('Checkout closure requires reconciliation');
   this.sql.exec(`INSERT INTO ${this.closures} VALUES (?,'closing')`,id);
   return row;
  });
 }
 recordClosure(id,state){
  if(!['closed','review','paid'].includes(state))throw Error('Invalid closure state');
  return this.storage.transactionSync(()=>{
   const row=this.get(id);if(!row?.closeState||(state==='paid'&&row.state!=='verified'))throw Error('Closure not claimed');
   this.sql.exec(`UPDATE ${this.closures} SET state=? WHERE booking_id=?`,state,id);
   return this.get(id);
  });
 }
}
// Trusted caller must establish exclusive channel and eligibility before use.
// A failed/ambiguous creation stays submitted; never silently creates another link.
export function createHostedCheckoutWorkflow({ledger,square,beginEligible}={}){
 if(!ledger||!square||typeof beginEligible!=='function')throw Error('Trusted checkout services required');
 return {
  async create(bookingId){
   const intent=await beginEligible(bookingId);
   if(intent?.bookingId!==bookingId)throw Error('Reservation unavailable');
   const row=ledger.prepare(intent);
   if(row.closeState)throw Error('Checkout closing or closed');
   if(row.state==='created')return row.checkout;
   const submitted=ledger.markSubmitted(bookingId);
   return ledger.markCreated(bookingId,await (ledger.purpose==='balance'?square.createBalanceLink(submitted):square.createReservationLink(submitted))).checkout;
  },
  async recover(bookingId){
   const row=ledger.get(bookingId);if(row?.state!=='submitted')throw Error('No unresolved checkout creation');
   return ledger.markCreated(bookingId,await (ledger.purpose==='balance'?square.recoverBalanceLink(row.intent):square.recoverReservationLink(row.intent))).checkout;
  },
  async verify(bookingId,paymentId){
   const row=ledger.get(bookingId);
   if(!row||!['created','verified'].includes(row.state))throw Error('Checkout unavailable');
   return ledger.markVerified(bookingId,await (ledger.purpose==='balance'?square.readBalancePayment(paymentId,row.intent,row.checkout):square.readReservationPayment(paymentId,row.intent,row.checkout)));
  }
 };
}

// Explicit owner/maintenance invocation only. No scheduling. A cancelled
// order without tenders still retains the original channel claim; later
// confirmed provider payments are reconciled rather than ignored.
export function createHostedCheckoutRecovery({ledger,square,assertClosureEligible,finalize}={}){
 if(!ledger||!square||typeof assertClosureEligible!=='function'||typeof finalize!=='function')throw Error('Trusted recovery services required');
 const apply=async(id,result)=>{
  if(result?.status==='paid'){
   const row=ledger.markVerified(id,result.payment);
   const disposition=await finalize(id,row.paymentReference);
   if(ledger.get(id).closeState)ledger.recordClosure(id,'paid');
   return {status:'paid',disposition};
  }
  if(result?.status==='cancelled_no_tender'){
   if(ledger.get(id).closeState)ledger.recordClosure(id,'closed');
   return {status:'cancelled_no_tender'};
  }
  if(result?.status==='unpaid_or_pending'){
   if(ledger.get(id).closeState)ledger.recordClosure(id,'review');
   return {status:'pending_review'};
  }
  throw Error('Unexpected provider result');
 };
 return {
  async reconcile(id){
   const row=ledger.get(id);
   if(!row||!['created','verified'].includes(row.state))throw Error('Checkout unavailable');
   return apply(id,await (ledger.purpose==='balance'?square.inspectBalance(row.intent,row.checkout):square.inspectReservation(row.intent,row.checkout)));
  },
  async close(id){
   const row=ledger.markClosing(id,()=>assertClosureEligible(id));
   try{return await apply(id,await (ledger.purpose==='balance'?square.closeBalanceLink(row.intent,row.checkout):square.closeReservationLink(row.intent,row.checkout)))}
   catch{ledger.recordClosure(id,'review');return {status:'pending_review'}}
  }
 };
}
