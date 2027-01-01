import {VenueReceivableStore,configuredVenueAccount,centralServiceDate,noVenueTenderEvidence} from './venue-billing.mjs';
import {createLiveRefundAdapter} from './production-refunds.mjs';
import {sharedPaymentView,readAlternatePaymentApproval,alternatePaymentProjection} from './shared-payment-view.mjs';
import {SharedSquareCheckout} from './shared-square-checkout.mjs';
import {sharedLedgerEnabled,sharedLedgerOwnerAuthorized,alternateApprovalEnabled,alternatePaymentDestinations} from './shared-payment-production-gate.mjs';
import {createSquareHostedCheckout,createLiveSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {manualExcursionActorAuthorized} from './manual-excursion-gate.mjs';
import {riderPreview} from './rider-request.mjs';
import {POLICY,protectedWindow,quote as excursionQuote} from './domain.mjs';
import {validExcursionPatch} from './owner-excursion-review-host.mjs';
import {readCoordinatorPaymentHistory} from './coordinator-payment-history.mjs';
import {assertCollectiblePaymentReference,assertUnusedLegacyPaymentReference} from './legacy-payment-reference-guard.mjs';
import {SharedPaymentStore} from './shared-payment-store.mjs';
import {BookingNotifications,notificationsEnabled,oneSignalSender} from './booking-notifications.mjs';
import {resolveSettlementReceipt} from './settlement-receipt-resolver.mjs';
import {SquareFeeLedger} from './square-fees.mjs';
import {readFinancialPage,readDriverPayment,readRiderPayment} from './financial-reconciliation.mjs';
import {paymentQuote} from './payment-policy.mjs';
import {ReservationPaymentAttempts} from './reservation-payment-attempt.mjs';
import {HostedCheckoutIntents} from './hosted-checkout-intents.mjs';
import {PaymentIntents} from './payment-intents.mjs';
import {StandardRouteBudget} from './standard-route-budget.mjs';
import {StandardRiderBookingStore} from './standard-rider-booking-store.mjs';
import {ReservationLock} from './reservation-lock.mjs';
import * as lifecycle from './lifecycle.mjs';
import {excursionView} from './booking-view.mjs';
import {projectPending} from './booking-projection.mjs';
// Internal trusted command interface. Never forward arbitrary rider JSON here.
// The Worker must authenticate, resolve ownership, compute routing inputs and verify payment first.
const nonempty=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const whole=n=>Number.isSafeInteger(n)&&n>=0;
export class BookingCoordinator extends ReservationLock {
 constructor(ctx,env={},canPush=async()=>false){
  super(ctx);
  this.env=env;this.canPush=canPush;
  this.sql.exec('CREATE TABLE IF NOT EXISTS reservation_payment_dispositions (reference TEXT PRIMARY KEY, booking_id TEXT NOT NULL UNIQUE, attempt_id TEXT NOT NULL, disposition TEXT NOT NULL, amount_cents INTEGER NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS refund_queue (booking_id TEXT PRIMARY KEY, payment_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL)');
  const guardHostedReference=(table,reference)=>{
   if(this.sql.exec('SELECT reference FROM charge_intents WHERE reference=?',reference).toArray().length||this.sql.exec('SELECT payment_id FROM '+table+' WHERE payment_id=?',reference).toArray().length)throw Error('Payment reference belongs to another intent');
  };
  const guardHostedIdentity=(table,{linkId,orderId})=>{
   if(this.sql.exec('SELECT booking_id FROM '+table+' WHERE link_id=? OR order_id=?',linkId,orderId).toArray().length||this.sql.exec("SELECT booking_id FROM shared_square_checkouts WHERE json_extract(checkout,'$.linkId')=? OR json_extract(checkout,'$.orderId')=?",linkId,orderId).toArray().length)throw Error('Checkout identity belongs to another intent');
  };
  this.sharedSquare=new SharedSquareCheckout(this.sql,this.env.EXCURSION_ENVIRONMENT==='production'?'production':'sandbox');
  this.sql.exec('CREATE TABLE IF NOT EXISTS shared_refund_attempts (refund_key TEXT PRIMARY KEY, booking_id TEXT NOT NULL, payment_id TEXT NOT NULL, amount_cents INTEGER NOT NULL, receipt_state TEXT NOT NULL, state TEXT NOT NULL, refund_ref TEXT UNIQUE)');
  this.sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_refund_active ON shared_refund_attempts(booking_id) WHERE state!='APPLIED'");
  this.sql.exec('CREATE TABLE IF NOT EXISTS shared_payment_refunds (reference TEXT PRIMARY KEY, booking_id TEXT NOT NULL, payment_reference TEXT NOT NULL, payload TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS alternate_payment_approvals (booking_id TEXT PRIMARY KEY, approval TEXT NOT NULL)');
  const legacyOnly=id=>{if(readAlternatePaymentApproval(this.sql,id))throw Error('Alternate payment requires reconciliation');if(this.sql.exec('SELECT booking_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',id).toArray().length)throw Error('Shared checkout requires reconciliation');if(this.sql.exec('SELECT booking_id FROM shared_payment_receipts WHERE booking_id=? LIMIT 1',id).toArray().length)throw Error('Shared payment requires reconciliation')};
  const checkoutEnvironment=env.EXCURSION_ENVIRONMENT==='production'?'production':'sandbox';
  this.hostedCheckout=new HostedCheckoutIntents(this.storage,{
   environment:checkoutEnvironment,prepareGuard:id=>{legacyOnly(id);if(this.paymentAttempts.get(id)||this.paymentIntents.get(id,'reservation'))throw Error('Saved-card attempt requires reconciliation')},
   verifyGuard:ref=>{guardHostedReference('hosted_balance_intents',ref);assertCollectiblePaymentReference(this.sql,ref)},identityGuard:ids=>guardHostedIdentity('hosted_balance_intents',ids)
  });
  this.hostedBalance=new HostedCheckoutIntents(this.storage,{purpose:'balance',environment:checkoutEnvironment,
   prepareGuard:id=>{legacyOnly(id);if(this.paymentIntents.get(id,'balance'))throw Error('Saved-card balance requires reconciliation')},
   verifyGuard:ref=>{guardHostedReference('hosted_checkout_intents',ref);assertCollectiblePaymentReference(this.sql,ref)},identityGuard:ids=>guardHostedIdentity('hosted_checkout_intents',ids)
  });
  const savedGuard=id=>{legacyOnly(id);if(this.hostedCheckout.get(id))throw Error('Hosted checkout requires reconciliation')};
  this.paymentAttempts=new ReservationPaymentAttempts(this.storage,savedGuard);
  this.paymentIntents=new PaymentIntents(this.storage,{reservationGuard:savedGuard,balanceGuard:id=>{legacyOnly(id);if(this.hostedBalance.get(id))throw Error('Hosted balance requires reconciliation')},verifyGuard:reference=>{if(this.sql.exec('SELECT payment_id FROM hosted_checkout_intents WHERE payment_id=?',reference).toArray().length||this.sql.exec('SELECT payment_id FROM hosted_balance_intents WHERE payment_id=?',reference).toArray().length)throw Error('Payment reference belongs to hosted checkout');assertCollectiblePaymentReference(this.sql,reference)}});
  this.squareFees=new SquareFeeLedger(this.storage);
  this.projectionTask=null;
  this.sql.exec('CREATE TABLE IF NOT EXISTS excursion_balance_settlements (booking_id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, method TEXT NOT NULL, amount_cents INTEGER NOT NULL, settled_ms INTEGER NOT NULL, confirmed_by TEXT)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS hosted_verification_limit (booking_id TEXT NOT NULL, purpose TEXT NOT NULL, last_ms INTEGER NOT NULL, PRIMARY KEY(booking_id,purpose))');
  this.sql.exec('CREATE TABLE IF NOT EXISTS booking_state (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, record TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS booking_rider_owners (booking_id TEXT PRIMARY KEY, rider_id TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS owner_excursion_closed_attempts (booking_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS owner_excursion_requests (booking_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, rider_id TEXT NOT NULL, request_hash TEXT NOT NULL, consent TEXT NOT NULL, created_ms INTEGER NOT NULL, result TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS excursion_owner_amendments (booking_id TEXT NOT NULL, prior_revision INTEGER NOT NULL, actor_id TEXT NOT NULL, amended_ms INTEGER NOT NULL, previous_record TEXT NOT NULL, PRIMARY KEY(booking_id,prior_revision))');
  this.sql.exec('CREATE TABLE IF NOT EXISTS excursion_owner_contact (booking_id TEXT PRIMARY KEY, name TEXT, phone TEXT)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS excursion_contact_amendments (booking_id TEXT NOT NULL, prior_revision INTEGER NOT NULL, actor_id TEXT NOT NULL, amended_ms INTEGER NOT NULL, previous_contact TEXT, PRIMARY KEY(booking_id,prior_revision))');
  this.sql.exec('CREATE TABLE IF NOT EXISTS booking_commands (command_id TEXT PRIMARY KEY, payload TEXT NOT NULL, result TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS booking_projection (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, record TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS payment_references (reference TEXT PRIMARY KEY, booking_id TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_payment_settlements (booking_id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, method TEXT NOT NULL, amount_cents INTEGER NOT NULL, settled_ms INTEGER NOT NULL, confirmed_by TEXT)');
  this.sharedPayments=new SharedPaymentStore(this.storage,{legacyGuard:ref=>assertUnusedLegacyPaymentReference(this.sql,ref)});
  const routeLimit=v=>typeof v==='string'&&/^\d{1,8}$/.test(v)?Number(v):0;
  this.standardRouteBudget=new StandardRouteBudget(this.storage,{dailyTotal:routeLimit(env.EXCURSION_ROUTE_DAILY_CAP),dailyPerRider:routeLimit(env.EXCURSION_ROUTE_RIDER_DAILY_CAP)});
  this.notices=new BookingNotifications(this.storage);
  this.noticeTask=null;
  this.venueReceivables=new VenueReceivableStore(this.storage);this.venueReceivables.initialize();
  this.standardRiders=new StandardRiderBookingStore({storage:this.storage,commitDispatch:(c,now,options)=>this.commit(c,now,null,options),notice:(...args)=>this.notice(...args),venueStore:this.venueReceivables,resolveVenueAccount:id=>configuredVenueAccount(env,id),requireFinancialTerms:env.EXCURSION_ENVIRONMENT==='production'&&env.EXCURSION_STANDARD_SETTLEMENT_ENABLED==='true'});
 }
 notice(...args){if(notificationsEnabled(this.env))this.notices.enqueue(...args)}
 noticeOwnedExcursion(id,revision,now,kind='update'){
  if(!notificationsEnabled(this.env))return;
  const owner=this.sql.exec("SELECT rider_id FROM booking_rider_owners WHERE booking_id=?",id).toArray()[0];
  if(owner)this.notice("excursion:"+id+":"+revision+(kind==="cancel"?":cancel":""),owner.rider_id,"rider_update",now);
 }
 async scheduleNotices(){
  if(!notificationsEnabled(this.env))return;
  const when=Date.now()+1000,existing=await this.storage.getAlarm();
  if(existing===null||existing>when)await this.storage.setAlarm(when);
 }
 async flushNotices(){
  if(!notificationsEnabled(this.env))return;
  if(this.noticeTask)return this.noticeTask;
  this.noticeTask=this.notices.drain({send:oneSignalSender(this.env),canPush:this.canPush}).finally(()=>{this.noticeTask=null});
  return this.noticeTask;
 }
 async flushProjection(){
  if(!this.env.BOOKING_PROJECTION_KV)return {written:0,failed:0,disabled:true};
  if(this.projectionTask)return this.projectionTask;
  this.projectionTask=projectPending(this.sql,this.env.BOOKING_PROJECTION_KV).finally(()=>{this.projectionTask=null;});
  return this.projectionTask;
 }
 async scheduleProjection(){
  if(!this.env.BOOKING_PROJECTION_KV)return;
  const when=Date.now()+60000;
  const existing=await this.storage.getAlarm();
  if(existing===null||existing>when)await this.storage.setAlarm(when);
 }
 async alarm(){
  if(!this.env.BOOKING_PROJECTION_KV&&!notificationsEnabled(this.env))return;
  // Arm the next attempt before I/O, so a restart cannot strand the queue.
  await this.storage.setAlarm(Date.now()+(notificationsEnabled(this.env)?30000:60000));
  await this.flushNotices();
  await this.flushProjection();
  // A periodic alarm is intentionally retained while the projection binding
  // is enabled; this avoids a lost wakeup during concurrent booking updates.
 }
 async fetch(request){
  // Private binding only. Gateway authenticates actor and confirms manual receipt.
  if(new URL(request.url).pathname==='/settlement-receipt'){
   if(request.method!=='POST')return new Response(null,{status:405});
   try{
    const {bookingId,expectedRevision,action,actor}=await request.json();
    const receipt=await resolveSettlementReceipt({sql:this.sql,intents:this.paymentIntents,bookingId,expectedRevision,action,actor});
    return Response.json(receipt??{error:'receipt not verified'},{status:receipt?200:409,headers:{'Cache-Control':'no-store'}});
   }catch{return Response.json({error:'receipt not verified'},{status:409})}
  }
  // Private binding only: authenticated gateway resolves the receipt and actor.
  if(request.method==='POST'&&['/standard-settlement','/excursion-settlement'].includes(new URL(request.url).pathname)){
   try{
    const c=await request.json();
    if(!whole(c.expectedRevision))throw Error('Revision required');
    if(this.env.BOOKING_PROJECTION_KV)await this.scheduleProjection();
    const result=new URL(request.url).pathname==='/excursion-settlement'?this.settleExcursionBalance(c,Date.now()):c.method==='square'?this.finalizeStandardSquare({bookingId:c.bookingId,paymentReference:c.reference,expectedRevision:c.expectedRevision},Date.now()):this.recordStandardTender(c,Date.now());
    if(this.env.BOOKING_PROJECTION_KV){try{await this.flushProjection()}catch{}}
    return Response.json({ok:true,revision:result.revision},{headers:{'Cache-Control':'no-store'}});
   }catch{return Response.json({error:'settlement requires review'},{status:409})}
  }
  // Private authenticated host supplies actor; never forward browser headers.
  if(new URL(request.url).pathname==='/owned-rider-payment'){
   if(request.method!=='POST')return new Response(null,{status:405});
   try{
    const {id,actor}=await request.json();
    if(!this.readOwnedContext(id,actor))return Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store'}});
    const view=this.readSharedRiderPayment(id,actor,Date.now())??readRiderPayment(this.sql,id);
    return Response.json(view??{error:'not found'},{status:view?200:404,headers:{'Cache-Control':'no-store'}});
   }catch{return Response.json({error:'payment view unavailable'},{status:503,headers:{'Cache-Control':'no-store'}})}
  }
  if(request.method==='GET'&&new URL(request.url).pathname==='/rider-payment'){
   try{
    const view=readRiderPayment(this.sql,new URL(request.url).searchParams.get('id'),{shared:sharedLedgerEnabled(this.env)});
    return Response.json(view??{error:'not found'},{status:view?200:404,headers:{'Cache-Control':'no-store'}});
   }catch{return Response.json({error:'payment view unavailable'},{status:503})}
  }
  if(request.method==='GET'&&new URL(request.url).pathname==='/driver-payment'){
   try{
    const view=readDriverPayment(this.sql,new URL(request.url).searchParams.get('id'),{shared:sharedLedgerEnabled(this.env)});
    return Response.json(view??{error:'not found'},{status:view?200:404,headers:{'Cache-Control':'no-store'}});
   }catch{return Response.json({error:'payment view unavailable'},{status:503})}
  }
  // Private binding only; public Worker must authenticate Admin role first.
  if(request.method==='GET'&&new URL(request.url).pathname==='/finance'){
   try{
    const p=new URL(request.url).searchParams;
    return Response.json(readFinancialPage(this.sql,{after:p.get('after')??'',limit:Number(p.get('limit')??25),shared:sharedLedgerEnabled(this.env)}),{headers:{'Cache-Control':'no-store'}});
   }catch{return Response.json({error:'financial view unavailable'},{status:503})}
  }
  // Do not allow arbitrary paths to fall through to dispatch commands.
  if(new URL(request.url).pathname!=='/')return new Response('Not found',{status:404});
  if(request.method!=='POST')return new Response('Method not allowed',{status:405});
  let c;try{c=await request.json()}catch{return Response.json({ok:false,error:'invalid JSON'},{status:400})}
  try{
   // Generic commands must never manufacture a payment from caller flags.
   // Verified finalization and authenticated tender routes are separate.
   if(['confirm','settle','standard_settle'].includes(c?.action))return Response.json({ok:false,error:'dedicated financial operation required'},{status:403,headers:{'Cache-Control':'no-store'}});
   // Ensure recovery is armed before committing any booking with projection enabled.
   if(this.env.BOOKING_PROJECTION_KV)await this.scheduleProjection();
   const result=this.execute(c,Date.now());
   if(result.ok&&this.env.BOOKING_PROJECTION_KV){
    // A committed booking must not be reported as failed because KV is unavailable.
    try{await this.flushProjection();}catch{}
   }
   return Response.json(result,{status:result.ok?200:409});
  }catch{return Response.json({ok:false,error:'transaction failed'},{status:503})}
 }
 // Bound explicit provider verification retries, across clients and restarts.
 reserveHostedVerification(bookingId,purpose,now=Date.now()){
  if(!nonempty(bookingId)||!['reservation','balance'].includes(purpose)||!whole(now))return false;
  return this.storage.transactionSync(()=>{
   const row=this.sql.exec('SELECT last_ms FROM hosted_verification_limit WHERE booking_id=? AND purpose=?',bookingId,purpose).toArray()[0];
   if(row&&now-row.last_ms<15000)return false;
   this.sql.exec('INSERT INTO hosted_verification_limit VALUES (?,?,?) ON CONFLICT(booking_id,purpose) DO UPDATE SET last_ms=excluded.last_ms',bookingId,purpose,now);return true;
  });
 }
 // Private entry point; upstream must independently authenticate the owner or rider.
 async beginHostedReservation({bookingId,actor},now){
  if(!nonempty(bookingId)||!['owner','rider'].includes(actor?.role)||!nonempty(actor.id)||!whole(now)||(actor.role==='rider'&&!this.readOwnedContext(bookingId,actor)))throw Error('Authorized actor and valid booking required');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['brc-hosted-reservation-v1',bookingId])));
  const key=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  const intent={bookingId,bookingReference:'brc-'+key.slice(0,36),idempotencyKey:'brc-hosted-'+key,purpose:'reservation',amountCents:6000,authorized:true};
  return this.hostedCheckout.prepare(intent,()=>{
   if(actor.role==='rider'&&!this.readOwnedContext(bookingId,actor))throw Error('Booking unavailable');
   const row=this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0];
   const b=row?JSON.parse(row.record):null;
   const hold=this.sql.exec('SELECT * FROM reservations WHERE id=?',bookingId).toArray()[0];
   if(!b||b.kind==='standard'||b.status!=='awaiting_payment'||b.driverApproved!==true||b.paidCents!==0||!whole(b.holdExpiresMs)||b.holdExpiresMs<=now||hold?.state!=='hold'||hold.expires_ms!==b.holdExpiresMs)throw Error('Reservation unavailable');
  }).intent;
 }
 // Owner-assisted final balance. Amount and revision are never accepted from
 // client input. The existing payment method must already be Square.
 async beginHostedBalance({bookingId,actor},now){
  if(!nonempty(bookingId)||!['owner','rider'].includes(actor?.role)||!nonempty(actor.id)||!whole(now)||(actor.role==='rider'&&!this.readOwnedContext(bookingId,actor)))throw Error('Authorized actor and valid booking required');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['brc-hosted-balance-v1',bookingId])));
  const key=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  const row=this.sql.exec('SELECT * FROM booking_state WHERE id=?',bookingId).toArray()[0];
  const b=row?JSON.parse(row.record):null;
  if(!b||b.kind==='standard'||b.status!=='awaiting_balance'||b.paymentMethod!=='square'||!whole(b.finalFare?.balanceCents)||b.finalFare.balanceCents<=0||b.finalFare.totalCents-b.paidCents!==b.finalFare.balanceCents)throw Error('Balance unavailable');
  const intent={bookingId,bookingReference:'brc-'+key.slice(0,36),idempotencyKey:'brc-hosted-'+key,purpose:'balance',amountCents:b.finalFare.balanceCents,authorized:true};
  return this.hostedBalance.prepare(intent,()=>{
   if((actor.role==='rider'&&!this.readOwnedContext(bookingId,actor))||this.sql.exec('SELECT revision FROM booking_state WHERE id=?',bookingId).toArray()[0]?.revision!==row.revision)throw Error('Balance changed');
  }).intent;
 }
 // Standard ride payment only after completion; amount comes from the locked final fare.
 async beginStandardHostedBalance({bookingId,actor},now){
  if(!nonempty(bookingId)||!whole(now)||!['owner','rider'].includes(actor?.role)||!nonempty(actor.id)||!this.standardRiders.isManaged(bookingId)||(actor.role==='rider'&&!this.readOwnedContext(bookingId,actor)))throw Error('Booking unavailable');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['brc-standard-hosted-balance-v1',bookingId])));
  const key=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  const row=this.sql.exec('SELECT revision,record FROM booking_state WHERE id=?',bookingId).toArray()[0],b=row?JSON.parse(row.record):null;
  if(b?.kind!=='standard'||b.status!=='completed'||b.paymentStatus!=='awaiting_payment'||b.paymentMethod!=='square'||b.paidCents!==0||!whole(b.fareCents)||b.fareCents<=0||b.finalFare?.totalCents!==b.fareCents||b.finalFare.surchargeCents!==0)throw Error('Standard balance unavailable');
  const intent={bookingId,bookingReference:'brc-'+key.slice(0,36),idempotencyKey:'brc-hosted-'+key,purpose:'balance',amountCents:b.fareCents,authorized:true};
  return this.hostedBalance.prepare(intent,()=>{
   if((actor.role==='rider'&&!this.readOwnedContext(bookingId,actor))||this.sql.exec('SELECT revision FROM booking_state WHERE id=?',bookingId).toArray()[0]?.revision!==row.revision||this.hostedCheckout.get(bookingId)||this.paymentAttempts.get(bookingId)||this.paymentIntents.get(bookingId,'reservation'))throw Error('Payment channel or fare changed');
  }).intent;
 }
 finalizeStandardHostedBalance({bookingId,paymentReference},now){
  return this.storage.transactionSync(()=>{
   const p=this.hostedBalance.get(bookingId);
   if(!this.standardRiders.isManaged(bookingId)||p?.state!=='verified'||p.paymentReference!==paymentReference||p.intent.bookingId!==bookingId||this.paymentIntents.get(bookingId,'balance')||this.paymentIntents.get(bookingId,'reservation')||this.hostedCheckout.get(bookingId))throw Error('Verified standard hosted payment required');
   const row=this.sql.exec('SELECT revision FROM booking_state WHERE id=?',bookingId).toArray()[0];
   if(!row)throw Error('Booking unavailable');
   return this.#settleStandard({bookingId,reference:paymentReference,method:'square',amountCents:p.intent.amountCents,confirmedBy:null,expectedRevision:row.revision,hosted:true},now);
  });
 }
 finalizeHostedBalance({bookingId,paymentReference},now){
  const p=this.hostedBalance.get(bookingId);
  if(p?.state!=='verified'||p.paymentReference!==paymentReference)throw Error('Verified hosted balance required');
  const row=this.sql.exec('SELECT revision FROM booking_state WHERE id=?',bookingId).toArray()[0];
  if(!row)throw Error('Booking unavailable');
  return this.settleExcursionBalance({bookingId,reference:paymentReference,method:'square',amountCents:p.intent.amountCents,expectedRevision:row.revision},now);
 }
 // Synchronous private closure check, invoked within the journal transaction.
 assertHostedClosureEligible(bookingId,now){
  if(!nonempty(bookingId)||!whole(now))throw Error('Invalid closure context');
  const row=this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0];
  const b=row?JSON.parse(row.record):null;
  if(!b||!(['expired','cancelled'].includes(b.status)||(b.status==='awaiting_payment'&&whole(b.holdExpiresMs)&&now>=b.holdExpiresMs)))throw Error('Reservation still eligible or not found');
 }
 // Consume only the private, independently verified hosted checkout ledger.
 finalizeHostedReservation({bookingId,paymentReference},now){
  if(!whole(now))throw Error('Invalid clock');
  return this.storage.transactionSync(()=>{
   const paid=this.hostedCheckout.get(bookingId);
   if(paid?.state!=='verified'||paid.paymentReference!==paymentReference||paid.intent.amountCents!==6000||this.paymentAttempts.get(bookingId)||this.paymentIntents.get(bookingId,'reservation'))throw Error('Verified exclusive checkout required');
   const attemptId='hosted:'+paid.checkout.linkId;
   const prior=this.sql.exec('SELECT * FROM reservation_payment_dispositions WHERE booking_id=?',bookingId).toArray()[0];
   if(prior){
    if(prior.reference!==paymentReference||prior.attempt_id!==attemptId)throw Error('Conflicting disposition');
    return {confirmed:prior.disposition==='confirmed',refundPending:prior.disposition==='refund_pending'&&this.sql.exec('SELECT state FROM refund_queue WHERE booking_id=?',bookingId).toArray()[0]?.state!=='completed'};
   }
   const row=this.sql.exec('SELECT * FROM booking_state WHERE id=?',bookingId).toArray()[0];
   if(!row||this.sql.exec('SELECT reference FROM payment_references WHERE reference=?',paymentReference).toArray().length)throw Error('Invalid payment disposition');
   const provider={table:'hosted_checkout_intents',bookingId,purpose:'reservation'};
   assertCollectiblePaymentReference(this.sql,paymentReference,provider);
   const b=JSON.parse(row.record);
   let confirmed=false;
   if(b.status==='awaiting_payment'){
    const result=this.commit({id:bookingId,commandId:'hosted-finalize:'+paid.intent.idempotencyKey,expectedRevision:row.revision,action:'confirm',input:{payment:{reference:paymentReference,amountCents:6000,verified:true,method:'square',hostedCheckoutVerified:true}}},now,provider);
    confirmed=result.ok===true;
   }
   if(!confirmed)this.sql.exec('INSERT INTO payment_references VALUES (?,?)',paymentReference,bookingId);
   this.sql.exec('INSERT INTO reservation_payment_dispositions VALUES (?,?,?,?,?)',paymentReference,bookingId,attemptId,confirmed?'confirmed':'refund_pending',6000);
   if(!confirmed)this.enqueueRefund(bookingId,paymentReference);
   return {confirmed,refundPending:!confirmed};
  });
 }
 // Internal only. Consume the authoritative verified ledger, not caller payment flags.
 finalizeReservationPayment({bookingId,attemptId,paymentReference},now){
  return this.storage.transactionSync(()=>{
   const fail=()=>{throw Error('Verified reservation payment required')};
   const attempt=this.paymentAttempts.get(bookingId);
   const paid=this.paymentIntents.get(bookingId,'reservation');
   if(this.hostedCheckout.get(bookingId)||!attempt||attempt.attempt_id!==attemptId||!['payment_verified','confirmed'].includes(attempt.state)||attempt.payment_ref!==paymentReference||paid?.state!=='verified'||paid.reference!==paymentReference||paid.intent.amountCents!==6000||paid.intent.cardId!==attempt.card_id||paid.intent.consentId!==attempt.consent_id)fail();
   const previous=this.sql.exec('SELECT * FROM reservation_payment_dispositions WHERE booking_id=?',bookingId).toArray()[0];
   if(previous){
    if(previous.reference!==paymentReference||previous.attempt_id!==attemptId)fail();
    return {confirmed:previous.disposition==='confirmed',refundPending:previous.disposition==='refund_pending'&&this.sql.exec('SELECT state FROM refund_queue WHERE booking_id=?',bookingId).toArray()[0]?.state!=='completed'};
   }
   const row=this.sql.exec('SELECT * FROM booking_state WHERE id=?',bookingId).toArray()[0];
   if(!row)fail();
   const booking=JSON.parse(row.record);
   const used=this.sql.exec('SELECT * FROM payment_references WHERE reference=?',paymentReference).toArray()[0];
   if(used)fail();
   const provider={table:'charge_intents',bookingId,purpose:'reservation'};
   assertCollectiblePaymentReference(this.sql,paymentReference,provider);
   let confirmed=false;
   if(booking.status==='awaiting_payment'){
    const result=this.commit({id:bookingId,commandId:'payment-finalize:'+attemptId,expectedRevision:row.revision,action:'confirm',input:{payment:{reference:paymentReference,amountCents:6000,verified:true,method:'square',cardAuthorization:true}}},now,provider);
    confirmed=result.ok===true;
   }
   // A paid but unconfirmed reservation requires a full refund, regardless of hold expiry.
   // Reserve the payment reference so it cannot be applied to another booking.
   if(!confirmed)this.sql.exec('INSERT INTO payment_references VALUES (?,?)',paymentReference,bookingId);
   this.sql.exec('INSERT INTO reservation_payment_dispositions VALUES (?,?,?,?,?)',paymentReference,bookingId,attemptId,confirmed?'confirmed':'refund_pending',6000);
   if(!confirmed)this.enqueueRefund(bookingId,paymentReference);
   return {confirmed,refundPending:!confirmed};
  });
 }
 // Internal provider-verified Square settlement. Never use a browser-supplied payment flag.
 finalizeStandardSquare({bookingId,paymentReference,expectedRevision},now){
  return this.storage.transactionSync(()=>{
   const paid=this.paymentIntents.get(bookingId,'balance');
   if(paid?.state!=='verified'||paid.reference!==paymentReference)throw Error('Verified standard ride payment required');
   return this.#settleStandard({bookingId,reference:paid.reference,method:'square',amountCents:paid.intent.amountCents,confirmedBy:null,expectedRevision},now);
  });
 }
 // Apply a verified excursion balance exactly once, without initiating a charge.
 settleExcursionBalance({bookingId,reference,method,amountCents,confirmedBy,expectedRevision},now){
  if(!nonempty(bookingId)||!nonempty(reference)||!whole(amountCents)||amountCents===0||!whole(expectedRevision)||!whole(now))throw Error('Invalid settlement');
  return this.storage.transactionSync(()=>{
   const sql=this.sql,row=sql.exec('SELECT * FROM booking_state WHERE id=?',bookingId).toArray()[0],b=row?JSON.parse(row.record):null;
   if(!b||b.sharedPaymentVersion||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',bookingId).toArray().length||b.kind==='standard'||b.paymentMethod!==method)throw Error('Invalid excursion payment method');
   const saved=this.paymentIntents.get(bookingId,'balance'),hosted=this.hostedBalance.get(bookingId);
   if(saved&&hosted)throw Error('Conflicting balance intents');
   const intent=hosted?{state:hosted.state,reference:hosted.paymentReference,intent:hosted.intent}:saved;
   if(method==='square'){
    if(intent?.state!=='verified'||intent.reference!==reference||intent.intent.amountCents!==amountCents)throw Error('Verified balance required');
   }else if(!['cash_app','venmo'].includes(method)||!nonempty(confirmedBy)||intent)throw Error('Alternate tender requires verified receipt and no Square balance attempt');
   const previous=sql.exec('SELECT * FROM excursion_balance_settlements WHERE booking_id=?',bookingId).toArray()[0];
   if(previous){
    if(previous.reference!==reference||previous.method!==method||previous.amount_cents!==amountCents||b.status!=='completed'||b.finalPaymentReference!==reference)throw Error('Conflicting settlement');
    return {ok:true,revision:row.revision,booking:b};
   }
   if(row.revision!==expectedRevision||b.status!=='awaiting_balance'||b.finalFare?.balanceCents!==amountCents)throw Error('Stale or invalid balance');
   if(sql.exec('SELECT reference FROM payment_references WHERE reference=?',reference).toArray().length)throw Error('Payment reference already used');
   const provider=sql.exec('SELECT booking_id,purpose FROM charge_intents WHERE reference=?',reference).toArray()[0];
   if(provider&&(method!=='square'||provider.booking_id!==bookingId||provider.purpose!=='balance'))throw Error('Payment reference belongs to another intent');
   if(sql.exec('SELECT payment_id FROM hosted_checkout_intents WHERE payment_id=?',reference).toArray().length)throw Error('Reservation payment cannot settle a balance');
   const hostedRef=sql.exec('SELECT booking_id FROM hosted_balance_intents WHERE payment_id=?',reference).toArray()[0];
   if(hostedRef&&(!hosted||hostedRef.booking_id!==bookingId||method!=='square'))throw Error('Payment reference belongs to another hosted intent');
   assertCollectiblePaymentReference(sql,reference,method==='square'?{table:hosted?'hosted_balance_intents':'charge_intents',bookingId,purpose:'balance'}:null);
   const next={...lifecycle.settle(b,{amountCents,reference,verified:true}),settledMs:now,...(hosted?{balanceChannel:'hosted_checkout'}:{})};
   const revision=row.revision+1,record=JSON.stringify(next);
   sql.exec('INSERT INTO excursion_balance_settlements VALUES (?,?,?,?,?,?)',bookingId,reference,method,amountCents,now,method==='square'?null:confirmedBy);
   sql.exec('INSERT INTO payment_references VALUES (?,?)',reference,bookingId);
   sql.exec('UPDATE booking_state SET revision=?,record=? WHERE id=?',revision,record,bookingId);
   sql.exec('INSERT INTO booking_projection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',bookingId,revision,record);
   this.noticeOwnedExcursion(bookingId,revision,now);
   return {ok:true,revision,booking:next};
  });
 }
 // Internal authenticated tender confirmation. The caller must verify actual
 // receipt of funds and supply the authenticated operator identity; not a rider claim.
 // No method switching is allowed here, especially after an uncertain Square attempt.
 recordStandardTender({bookingId,reference,method,amountCents,confirmedBy,expectedRevision},now){
  if(!['cash','cash_app','venmo'].includes(method)||!nonempty(confirmedBy))throw Error('Authenticated tender confirmation required');
  return this.storage.transactionSync(()=>{
   if(this.paymentIntents.get(bookingId,'balance')||this.paymentIntents.get(bookingId,'reservation')||this.hostedBalance.get(bookingId)||this.hostedCheckout.get(bookingId))throw Error('Square intent requires reconciliation');
   return this.#settleStandard({bookingId,reference,method,amountCents,confirmedBy,expectedRevision},now);
  });
 }
 // Only called within a transaction. Persist the receipt, booking revision and
 // projection together; a duplicate or conflicting confirmation cannot collect again.
  #settleStandard({bookingId,reference,method,amountCents,confirmedBy,expectedRevision,hosted=false},now){
  if(!nonempty(bookingId)||!nonempty(reference)||!whole(amountCents)||amountCents===0||!whole(now))throw Error('Invalid settlement');
  const sql=this.sql;
  const row=sql.exec('SELECT * FROM booking_state WHERE id=?',bookingId).toArray()[0];
  const b=row?JSON.parse(row.record):null;
  if(b?.kind!=='standard'||b.sharedPaymentVersion||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',bookingId).toArray().length||b.status!=='completed'||b.paymentMethod!==method||b.fareCents!==amountCents||b.finalFare?.totalCents!==amountCents||b.finalFare?.surchargeCents!==0)throw Error('Settlement does not match completed ride fare');
  const previous=sql.exec('SELECT * FROM standard_payment_settlements WHERE booking_id=?',bookingId).toArray()[0];
  if(previous){
   if(previous.reference!==reference||previous.method!==method||previous.amount_cents!==amountCents||b.paymentStatus!=='paid'||b.paidCents!==amountCents||b.finalPaymentReference!==reference)throw Error('Conflicting settlement');
   return {ok:true,revision:row.revision,booking:b};
  }
  if(expectedRevision!==undefined&&(!whole(expectedRevision)||row.revision!==expectedRevision))throw Error('Stale settlement revision');
  if(b.paymentStatus!=='awaiting_payment'||b.paidCents!==0)throw Error('Ride has no unsettled fare');
  if(sql.exec('SELECT reference FROM payment_references WHERE reference=?',reference).toArray().length)throw Error('Payment reference already used');
  const provider=sql.exec('SELECT booking_id,purpose FROM charge_intents WHERE reference=?',reference).toArray()[0];
  if(provider&&(method!=='square'||provider.booking_id!==bookingId||provider.purpose!=='balance'))throw Error('Payment reference belongs to a Square intent');
  const hostedRecord=this.hostedBalance.get(bookingId);
  if(sql.exec('SELECT payment_id FROM hosted_checkout_intents WHERE payment_id=?',reference).toArray().length)throw Error('Payment reference belongs to reservation');
  const hostedRef=sql.exec('SELECT booking_id FROM hosted_balance_intents WHERE payment_id=?',reference).toArray()[0];
  if(hosted?(method!=='square'||hostedRef?.booking_id!==bookingId||hostedRecord?.state!=='verified'||hostedRecord.paymentReference!==reference||hostedRecord.intent.amountCents!==amountCents):!!hostedRef||!!hostedRecord)throw Error('Hosted payment channel requires reconciliation');
  assertCollectiblePaymentReference(sql,reference,method==='square'?{table:hosted?'hosted_balance_intents':'charge_intents',bookingId,purpose:'balance'}:null);
  const next={...b,paidCents:amountCents,paymentStatus:'paid',finalPaymentReference:reference,settledMs:now,...(hosted?{balanceChannel:'hosted_checkout'}:{})};
  const revision=row.revision+1,record=JSON.stringify(next);
  sql.exec('INSERT INTO payment_references VALUES (?,?)',reference,bookingId);
  sql.exec('INSERT INTO standard_payment_settlements VALUES (?,?,?,?,?,?)',bookingId,reference,method,amountCents,now,confirmedBy);
  sql.exec('UPDATE booking_state SET revision=?,record=? WHERE id=?',revision,record,bookingId);
  sql.exec('INSERT INTO booking_projection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',bookingId,revision,record);
  const owner=sql.exec("SELECT rider_id FROM standard_rider_records WHERE id=?",bookingId).toArray()[0];
  if(owner)this.notice("standard:"+bookingId+":paid",owner.rider_id,"rider_update",now);
  return {ok:true,revision,booking:next};
 }
 // Phase 1 internal staging-only boundary. The owner gateway and complete
 // mixed-payment workflow are Phase 2; never forward arbitrary browser JSON.
 readUnifiedPaymentHistory(bookingId,now=Date.now()){
  return this.storage.transactionSync(()=>readCoordinatorPaymentHistory(this.sql,bookingId,now));
 }
 recordSharedBalance({bookingId,commandId,expectedRevision,method,reference,amountCents,actor},now){
  if(!sharedLedgerEnabled(this.env))throw Error('Shared payment writer disabled');
  if(!sharedLedgerOwnerAuthorized(this.env,actor))throw Error('Authenticated owner tender required');
  if(actor?.role!=='owner'||!nonempty(actor.id)||!nonempty(bookingId)||!nonempty(commandId)||!whole(expectedRevision)||!whole(now)||!whole(amountCents)||amountCents===0||!['cash','venmo','cash_app'].includes(method)||!nonempty(reference))throw Error('Authenticated owner tender required');
  const payload=JSON.stringify({type:'shared-balance',bookingId,commandId,expectedRevision,method,reference,amountCents,actorId:actor.id});
  return this.storage.transactionSync(()=>{
   const previous=this.sql.exec('SELECT * FROM booking_commands WHERE command_id=?',commandId).toArray()[0];
   if(previous){if(previous.payload!==payload)throw Error('Command conflict');return JSON.parse(previous.result)}
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(!h?.tracked||h.revision!==expectedRevision||h.reviewRequired||h.terminal||!h.balanceOpen||amountCents>h.collectibleCents)throw Error('Balance unavailable or stale');
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record);
   const shared=this.sharedPayments.read(bookingId);
   this.#consumeAlternateReceipt(bookingId,'balance',method,amountCents);
   const receipt={method,reference,purpose:'fare',amountCents,verified:true};
   const r=this.sharedPayments.recordInTransaction({bookingId,commandId,expectedRevision:shared.revision,terms:h.terms,receipt,actorId:actor.id,nowMs:now},{legacyReceipts:h.legacyReceipts,refunds:h.refunds});
   if(r.replayed)throw Error('Inconsistent payment command history');
   const paidCents=r.summary.farePaidCents,balanceCents=r.summary.balanceCents;
   const next={...b,sharedPaymentVersion:1,paidCents,...(b.kind==='standard'?{paymentStatus:balanceCents?'awaiting_payment':'paid'}:{status:balanceCents?'awaiting_balance':'completed',finalFare:{...b.finalFare,paidCents,balanceCents}}),...(!balanceCents?{settledMs:now}:{})};
   const revision=h.revision+1;
   if(!whole(revision))throw Error('Revision overflow');
   const record=JSON.stringify(next);
   this.sql.exec('UPDATE booking_state SET revision=?,record=? WHERE id=?',revision,record,bookingId);
   this.sql.exec('INSERT INTO booking_projection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',bookingId,revision,record);
   const verified=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(verified.summary.balanceCents!==balanceCents||verified.summary.farePaidCents!==paidCents)throw Error('Ledger projection mismatch');
   const result={ok:true,revision,booking:next,balanceCents};
   this.sql.exec('INSERT INTO booking_commands VALUES (?,?,?)',commandId,payload,JSON.stringify(result));
   return result;
  });
 }
 // Private view methods retain the existing owner/rider authorization boundary.
 // Existing projections stay in use until the separately gated ledger is ready.
 readSharedRiderPayment(id,actor,now){
  if(!sharedLedgerEnabled(this.env)||!this.readOwnedContext(id,actor))return null;
  return this.storage.transactionSync(()=>sharedPaymentView(this.sql,id,now,{alternateEnabled:alternateApprovalEnabled(this.env),alternateDestinations:alternatePaymentDestinations(this.env)??{}}));
 }
 readSharedOwnerPayment(id,actor,now){
  this.assertSharedManual(actor,id,'read-payment',0,now);
  return this.storage.transactionSync(()=>sharedPaymentView(this.sql,id,now,{owner:true,alternateEnabled:alternateApprovalEnabled(this.env),alternateDestinations:alternatePaymentDestinations(this.env)??{}}));
 }
 recordAcknowledgedSharedBalance(input,now){
  if(input?.confirmedReceived!==true)throw Error('Confirmed manual balance receipt required');
  return this.recordSharedBalance(input,now);
 }
 // Gated reservation and tip commands. The owner must attest that the
 // manual tender has actually been received; provider receipts use a separate verified adapter.
 assertSharedManual(actor,bookingId,commandId,expectedRevision,now){
  if(!sharedLedgerEnabled(this.env))throw Error('Shared payment writer disabled');
  if(!sharedLedgerOwnerAuthorized(this.env,actor))throw Error('Authenticated owner required');
  if(actor?.role!=='owner'||!nonempty(actor.id)||!nonempty(bookingId)||!nonempty(commandId)||!whole(expectedRevision)||!whole(now))throw Error('Authenticated owner command required');
 }
 // Rider authority is limited to provider-verified hosted payments for their own booking.
 assertSharedSquareActor(actor,bookingId,commandId,expectedRevision,now){
  if(actor?.role==='rider'&&sharedLedgerEnabled(this.env)&&this.env.EXCURSION_ENVIRONMENT==='production'&&this.readOwnedContext(bookingId,actor)&&nonempty(commandId)&&whole(expectedRevision)&&whole(now))return;
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
 }
 sharedCommandReplay(commandId,payload){
  const previous=this.sql.exec('SELECT * FROM booking_commands WHERE command_id=?',commandId).toArray()[0];
  if(!previous)return null;
  if(previous.payload!==payload)throw Error('Command conflict');
  return JSON.parse(previous.result);
 }
 saveSharedCommand(bookingId,commandId,payload,h,next,now){
  const revision=h.revision+1;if(!whole(revision))throw Error('Revision overflow');
  const record=JSON.stringify(next);
  this.sql.exec('UPDATE booking_state SET revision=?,record=? WHERE id=?',revision,record,bookingId);
  this.sql.exec('INSERT INTO booking_projection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',bookingId,revision,record);
  const verified=readCoordinatorPaymentHistory(this.sql,bookingId,now);
  const result={ok:true,revision,booking:next,balanceCents:verified.summary.balanceCents,reservationOutstandingCents:verified.summary.reservationOutstandingCents,tipCents:verified.summary.tipCents};
  this.sql.exec('INSERT INTO booking_commands VALUES (?,?,?)',commandId,payload,JSON.stringify(result));
  return result;
 }
 // Approval is a durable collection fence, not a financial receipt. Stale and
 // expired links are hidden, but the fence survives until owner reconciliation.
 approveAlternatePayment({bookingId,commandId,expectedRevision,purpose,method,amountCents,establishedCustomer,goodPaymentStanding,actor},now){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(!alternateApprovalEnabled(this.env))throw Error('Alternate approval disabled');
  if(!['reservation','balance'].includes(purpose)||!['cash','cash_app','venmo'].includes(method)||!whole(amountCents)||amountCents===0||typeof establishedCustomer!=='boolean'||typeof goodPaymentStanding!=='boolean')throw Error('Invalid alternate approval');
  const payload=JSON.stringify({type:'alternate-approval',bookingId,commandId,expectedRevision,purpose,method,amountCents,establishedCustomer,goodPaymentStanding,actorId:actor.id});
  return this.storage.transactionSync(()=>{
   const previous=this.sharedCommandReplay(commandId,payload);if(previous)return previous;
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(!h?.tracked||h.revision!==expectedRevision||h.reviewRequired||h.terminal||amountCents!==h.collectibleCents||!(purpose==='reservation'?h.reservationOpen:h.balanceOpen)||readAlternatePaymentApproval(this.sql,bookingId))throw Error('Alternate payment unavailable or stale');
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record);
   if(b.kind!=='standard'&&purpose==='reservation'&&method!=='cash'&&!(establishedCustomer&&goodPaymentStanding))throw Error('Reviewed alternate reservation tender required');
   const saved=this.paymentAttempts.get(bookingId);
   if(saved&&saved.state!=='confirmed')throw Error('Existing card attempt requires reconciliation');
   // Unified history rejects unresolved card intents; this transaction
   // serializes approval with the existing provider claim.
   const lock=purpose==='reservation'?this.sql.exec('SELECT * FROM reservations WHERE id=?',bookingId).toArray()[0]:null;
   const cutoff=purpose==='reservation'?(b.kind==='standard'?lock?.start_ms:b.holdExpiresMs):now+30*60000;
   const expiresMs=Math.min(now+30*60000,cutoff);
   if(!whole(expiresMs)||expiresMs<=now||!whole(h.revision+1))throw Error('Approval expired');
   const approval={bookingId,purpose,method,amountCents,revision:h.revision+1,approvedMs:now,expiresMs,approvedBy:actor.id};
   this.sql.exec('INSERT INTO alternate_payment_approvals VALUES (?,?)',bookingId,JSON.stringify(approval));
   return this.saveSharedCommand(bookingId,commandId,payload,h,{...b,sharedPaymentVersion:1},now);
  });
 }
 reconcileAlternateNoTransfer({bookingId,commandId,expectedRevision,confirmedNoTransfer,actor},now){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(confirmedNoTransfer!==true)throw Error('Explicit no-transfer reconciliation required');
  const payload=JSON.stringify({type:'alternate-no-transfer',bookingId,commandId,expectedRevision,confirmedNoTransfer,actorId:actor.id});
  return this.storage.transactionSync(()=>{
   const previous=this.sharedCommandReplay(commandId,payload);if(previous)return previous;
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(!h?.tracked||h.revision!==expectedRevision||!readAlternatePaymentApproval(this.sql,bookingId))throw Error('Alternate payment unavailable or stale');
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record);
   this.sql.exec('DELETE FROM alternate_payment_approvals WHERE booking_id=?',bookingId);
   return this.saveSharedCommand(bookingId,commandId,payload,h,b,now);
  });
 }
 // Actual partial receipts reduce the unresolved amount but keep the fence;
 // a changed ledger revision hides the old approval link until reconciliation.
 #consumeAlternateReceipt(bookingId,purpose,method,amountCents){
  const approval=readAlternatePaymentApproval(this.sql,bookingId);
  if(!approval)return;
  if(approval.purpose!==purpose||approval.method!==method||amountCents>approval.amountCents)throw Error('Alternate approval does not match received payment');
  if(amountCents===approval.amountCents)this.sql.exec('DELETE FROM alternate_payment_approvals WHERE booking_id=?',bookingId);
  else this.sql.exec('UPDATE alternate_payment_approvals SET approval=? WHERE booking_id=?',JSON.stringify({...approval,originalAmountCents:approval.originalAmountCents??approval.amountCents,amountCents:approval.amountCents-amountCents}),bookingId);
 }
 configureStandardReservation({bookingId,commandId,expectedRevision,reservationRequiredCents,actor},now){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(!whole(reservationRequiredCents))throw Error('Invalid reservation amount');
  const payload=JSON.stringify({type:'standard-reservation-terms',bookingId,commandId,expectedRevision,reservationRequiredCents,actorId:actor.id});
  return this.storage.transactionSync(()=>{
   const previous=this.sharedCommandReplay(commandId,payload);if(previous)return previous;
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(readAlternatePaymentApproval(this.sql,bookingId)||!h?.tracked||h.revision!==expectedRevision||h.reviewRequired||h.terminal||reservationRequiredCents>h.terms.fareCents||h.summary.farePaidCents>0)throw Error('Reservation terms unavailable or stale');
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record);
   const lock=this.sql.exec('SELECT * FROM reservations WHERE id=?',bookingId).toArray()[0];
   if(b.kind!=='standard'||b.status!=='confirmed'||lock?.state!=='confirmed'||(reservationRequiredCents>0&&now>=lock.start_ms))throw Error('Reservation terms unavailable');
   return this.saveSharedCommand(bookingId,commandId,payload,h,{...b,reservationRequiredCents},now);
  });
 }
 recordSharedReservation({bookingId,commandId,expectedRevision,method,reference,amountCents,confirmedReceived,alternateApproved=false,establishedCustomer=false,goodPaymentStanding=false,actor},now){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(confirmedReceived!==true||!whole(amountCents)||!amountCents||!['cash','venmo','cash_app'].includes(method)||!nonempty(reference)||[alternateApproved,establishedCustomer,goodPaymentStanding].some(v=>typeof v!=='boolean'))throw Error('Confirmed manual reservation receipt required');
  const payload=JSON.stringify({type:'shared-reservation',bookingId,commandId,expectedRevision,method,reference,amountCents,actorId:actor.id,alternateApproved,establishedCustomer,goodPaymentStanding});
  return this.storage.transactionSync(()=>{
   const previous=this.sharedCommandReplay(commandId,payload);if(previous)return previous;
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(!h?.tracked||h.revision!==expectedRevision||h.reviewRequired||h.terminal||!h.reservationOpen||amountCents>h.collectibleCents)throw Error('Reservation unavailable or stale');
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record),standard=b.kind==='standard';
   if(!standard&&method!=='cash'&&!(alternateApproved&&establishedCustomer&&goodPaymentStanding))throw Error('Reviewed alternate reservation tender required');
   const shared=this.sharedPayments.read(bookingId);
   this.#consumeAlternateReceipt(bookingId,'reservation',method,amountCents);
   const receipt={method,reference,purpose:'reservation',amountCents,verified:true};
   const r=this.sharedPayments.recordInTransaction({bookingId,commandId,expectedRevision:shared.revision,terms:h.terms,receipt,actorId:actor.id,nowMs:now},{legacyReceipts:h.legacyReceipts,refunds:h.refunds});
   if(r.replayed)throw Error('Inconsistent payment command history');
   const paidCents=r.summary.farePaidCents,complete=r.summary.reservationOutstandingCents===0;
   let next={...b,sharedPaymentVersion:1,paidCents,reservationPaidCents:r.summary.reservationPaidCents};
   if(!standard&&complete){
    // A single lock transition confirms the full cumulative reservation, never a partial amount.
    const locked=super.apply({action:'confirm',id:bookingId},now);
    if(!locked.ok){
     // Actual tender is retained for reconciliation even if the dispatch slot was lost.
     const hold=this.sql.exec('SELECT * FROM reservations WHERE id=?',bookingId).toArray()[0];
     if(hold?.state==='hold')super.apply({action:'cancel',id:bookingId},now);
     next={...next,status:'cancelled',cancelReason:'driver',refundDueCents:paidCents,refundStatus:'pending'};
    }else next={...next,status:'confirmed',reservationChannel:'shared_receipts'};
   }
   return this.saveSharedCommand(bookingId,commandId,payload,h,next,now);
  });
 }
 recordSharedTip({bookingId,commandId,expectedRevision,method,reference,amountCents,confirmedReceived,actor},now){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(confirmedReceived!==true||!whole(amountCents)||!amountCents||!['cash','venmo','cash_app'].includes(method)||!nonempty(reference))throw Error('Confirmed manual tip required');
  const payload=JSON.stringify({type:'shared-tip',bookingId,commandId,expectedRevision,method,reference,amountCents,actorId:actor.id});
  return this.storage.transactionSync(()=>{
   const previous=this.sharedCommandReplay(commandId,payload);if(previous)return previous;
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(!h?.tracked||h.revision!==expectedRevision||!h.tipOpen)throw Error('Tip unavailable or stale');
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record);
   const shared=this.sharedPayments.read(bookingId);
   const r=this.sharedPayments.recordInTransaction({bookingId,commandId,expectedRevision:shared.revision,terms:h.terms,receipt:{method,reference,purpose:'tip',amountCents,verified:true},actorId:actor.id,nowMs:now},{legacyReceipts:h.legacyReceipts,refunds:h.refunds});
   if(r.replayed)throw Error('Inconsistent payment command history');
   return this.saveSharedCommand(bookingId,commandId,payload,h,{...b,sharedPaymentVersion:1,tipCents:r.summary.tipCents},now);
  });
 }
 // Private gated checkout claim; caller supplies a unique stable attempt ID
 // and server-generated provider identifiers after owner authentication.
 beginSharedSquareCheckout({bookingId,attemptId,expectedRevision,purpose,amountCents,bookingReference,idempotencyKey,actor},now){
  this.assertSharedSquareActor(actor,bookingId,attemptId,expectedRevision,now);
  return this.storage.transactionSync(()=>{
   if(readAlternatePaymentApproval(this.sql,bookingId))throw Error('Alternate payment requires reconciliation');
   const input={bookingId,attemptId,purpose,amountCents,bookingReference,idempotencyKey};
   const existing=this.sharedSquare.get(attemptId);
   if(existing)return this.sharedSquare.prepare(input);
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   if(!h?.tracked||h.revision!==expectedRevision||h.reviewRequired||h.terminal||!whole(amountCents)||amountCents===0||amountCents>h.collectibleCents||!(purpose==='reservation'?h.reservationOpen:purpose==='balance'&&h.balanceOpen))throw Error('Checkout unavailable or stale');
   return this.sharedSquare.prepare(input);
  });
 }
 // Only privately injected transport uses the existing hosted checkout
 // API. Never expose the transport or verified-receipt method in a public route.
 async createSharedSquareLink({attemptId,actor},now,square){
  const r=this.sharedSquare.get(attemptId);
  this.assertSharedSquareActor(actor,r?.booking_id,attemptId,0,now);
  const intent=this.storage.transactionSync(()=>{
   if(r.state!=='prepared')throw Error('Checkout requires reconciliation');
   const h=readCoordinatorPaymentHistory(this.sql,r.booking_id,now,attemptId);
   if(!h?.tracked||h.reviewRequired||h.terminal||!(r.purpose==='reservation'?h.reservationOpen:h.balanceOpen)||r.intent.amountCents>h.collectibleCents)throw Error('Checkout unavailable or stale');
   return this.sharedSquare.submit(attemptId);
  });
  const create=r.purpose==='reservation'?square.createReservationLink:square.createBalanceLink;
  const checkout=await create(intent);
  return this.storage.transactionSync(()=>this.sharedSquare.created(attemptId,checkout));
 }
 // Recovery is bounded and read-only; zero/ambiguous matches do not release
 // the claim or trigger creation. Existing provider validation checks the order.
 async recoverSharedSquareLink({attemptId,actor},now,square){
  const r=this.sharedSquare.get(attemptId);
  this.assertSharedSquareActor(actor,r?.booking_id,attemptId,0,now);
  if(r.state==='created')return r;
  if(r.state!=='submitted')throw Error('Checkout recovery unavailable');
  const recover=r.purpose==='reservation'?square.recoverReservationLink:square.recoverBalanceLink;
  const checkout=await recover(r.intent);
  return this.storage.transactionSync(()=>this.sharedSquare.created(attemptId,checkout));
 }
 async closeSharedSquareLink({attemptId,actor},now,square,clock=Date.now){
  const r=this.sharedSquare.get(attemptId);
  this.assertSharedManual(actor,r?.booking_id,attemptId,0,now);
  if(r.state==='closed')return {status:'closed'};
  if(['applied','late','refunded_late'].includes(r.state))return {status:'paid',result:r.result};
  if(r.state==='prepared')return this.storage.transactionSync(()=>this.sharedSquare.abandonPrepared(attemptId));
  if(!['created','closing'].includes(r.state))throw Error('Checkout recovery required before closure');
  const fresh=r.state==='created';
  // Claim deletion BEFORE I/O. After a lost response never repeat DELETE;
  // only inspect the authoritative order until the outcome is known.
  if(fresh)this.storage.transactionSync(()=>this.sharedSquare.beginClosing(attemptId));
  const operation=r.purpose==='reservation'?(fresh?square.closeReservationLink:square.inspectReservation):(fresh?square.closeBalanceLink:square.inspectBalance);
  const outcome=await operation(r.intent,r.checkout);
  if(outcome?.status==='paid')return {status:'paid',result:this.applyVerifiedSharedSquareReceipt({attemptId,payment:outcome.payment,actor},clock())};
  if(outcome?.status==='cancelled_no_tender')return this.storage.transactionSync(()=>{
   const latest=this.sharedSquare.get(attemptId);
   if(['applied','late','refunded_late'].includes(latest.state))return {status:'paid',result:latest.result};
   return this.sharedSquare.closeVerified(attemptId);
  });
  return {status:'review_required'};
 }
 async verifySharedSquarePayment({attemptId,paymentId,actor},now,square,clock=Date.now){
  const r=this.sharedSquare.get(attemptId);
  this.assertSharedSquareActor(actor,r?.booking_id,attemptId,0,now);
  if(['applied','late','refunded_late'].includes(r.state)){
   if(r.reference!==paymentId)throw Error('Conflicting checkout receipt');
   return r.result;
  }
  if(!['created','closing'].includes(r.state))throw Error('Checkout not created');
  const read=r.purpose==='reservation'?square.readReservationPayment:square.readBalancePayment;
  const payment=await read(paymentId,r.intent,r.checkout);
  if(payment?.reference!==paymentId)throw Error('Conflicting checkout receipt');
  // Check eligibility with the current clock at the point of committing, not
  // the pre-network timestamp. The trusted gateway supplies now as a function.
  return this.applyVerifiedSharedSquareReceipt({attemptId,payment,actor},clock());
 }
 applyVerifiedSharedSquareReceipt({attemptId,payment,actor},now){
  const initial=this.sharedSquare.get(attemptId);
  this.assertSharedSquareActor(actor,initial?.booking_id,attemptId,0,now);
  return this.storage.transactionSync(()=>{
   const r=this.sharedSquare.validatePayment(attemptId,payment);
   if(['applied','late','refunded_late'].includes(r.state))return r.result;
   const bookingId=r.booking_id,commandId='square:'+attemptId;
   assertCollectiblePaymentReference(this.sql,payment.reference);
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now,attemptId);
   const reservation=r.purpose==='reservation';
   // A genuine late payment must remain recorded even if it can no longer be
   // applied to a booking. Keep it fenced for refund/review, never book again.
   if(!h?.tracked||h.reviewRequired||h.terminal||!(reservation?h.reservationOpen:h.balanceOpen)||payment.amountCents>h.collectibleCents){
    const result={ok:true,applied:false,reviewRequired:true,receivedCents:payment.amountCents};
    this.sql.exec("UPDATE shared_square_checkouts SET state='late',reference=?,result=? WHERE attempt_id=?",payment.reference,JSON.stringify(result),attemptId);
    return result;
   }
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record);
   if(this.sql.exec('SELECT command_id FROM booking_commands WHERE command_id=?',commandId).toArray().length)throw Error('Checkout command conflict');
   const shared=this.sharedPayments.read(bookingId);
   const receipt={method:'square',reference:payment.reference,purpose:reservation?'reservation':'fare',amountCents:payment.amountCents,verified:true};
   const applied=this.sharedPayments.recordInTransaction({bookingId,commandId,expectedRevision:shared.revision,terms:h.terms,receipt,actorId:actor.id,nowMs:now},{legacyReceipts:h.legacyReceipts,refunds:h.refunds});
   const summary=applied.summary,paidCents=summary.farePaidCents,balanceCents=summary.balanceCents;
   let next={...b,sharedPaymentVersion:1,paidCents};
   if(reservation){
    next.reservationPaidCents=summary.reservationPaidCents;
    if(b.kind!=='standard'&&summary.reservationOutstandingCents===0){
     const locked=super.apply({action:'confirm',id:bookingId},now);
     if(locked.ok)next={...next,status:'confirmed',reservationChannel:'shared_receipts'};
     else {
      if(this.sql.exec("SELECT id FROM reservations WHERE id=? AND state='hold'",bookingId).toArray().length)super.apply({action:'cancel',id:bookingId},now);
      next={...next,status:'cancelled',cancelReason:'driver',refundDueCents:paidCents,refundStatus:'pending'};
     }
    }
   }else next={...next,...(b.kind==='standard'?{paymentStatus:balanceCents?'awaiting_payment':'paid'}:{status:balanceCents?'awaiting_balance':'completed',finalFare:{...b.finalFare,paidCents,balanceCents}}),...(!balanceCents?{settledMs:now}:{})};
   this.sql.exec("UPDATE shared_square_checkouts SET state='applied',reference=? WHERE attempt_id=?",payment.reference,attemptId);
   const result={...this.saveSharedCommand(bookingId,commandId,JSON.stringify({type:'shared-square-receipt',attemptId,reference:payment.reference}),h,next,now),applied:true};
   this.sql.exec('UPDATE shared_square_checkouts SET result=? WHERE attempt_id=?',JSON.stringify(result),attemptId);
   return result;
  });
 }
 // Reuse the configured production Square factory; sandbox credentials cannot enter production.
 sharedSquareTransport(attemptId,{accessToken,locationId,apiVersion,fetcher=fetch}={}){
  const r=this.sharedSquare.get(attemptId);
  if(!sharedLedgerEnabled(this.env)||!r)throw Error('Shared checkout disabled');
  const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',r.booking_id).toArray()[0]?.record??'null');
  if(!b)throw Error('Checkout booking missing');
  if(this.env.EXCURSION_ENVIRONMENT==='production')return createLiveSquareHostedCheckout({env:this.env,fetcher,purpose:r.purpose,rideKind:b.kind==='standard'?'standard':'excursion',shared:true});
  return createSquareHostedCheckout({accessToken,locationId,apiVersion,fetcher,purpose:r.purpose,rideKind:b.kind==='standard'?'standard':'excursion',environment:'sandbox',shared:true});
 }
 // Record actual refunds only against a pending cancellation obligation and
 // an identifiable shared reservation receipt; no money is sent by this method.
 recordSharedManualRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,confirmedReturned,actor},now){
  if(confirmedReturned!==true)throw Error('Confirmed refund required');
  if(this.sql.exec("SELECT refund_key FROM shared_refund_attempts WHERE booking_id=? AND state!='APPLIED'",bookingId).toArray().length)throw Error('Resolve pending shared Square refund first');
  return this.applySharedReservationRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor,providerVerified:false},now);
 }
 applySharedReservationRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor,providerVerified},now){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(!nonempty(paymentReference)||!nonempty(reference)||reference===paymentReference||!whole(amountCents)||amountCents===0)throw Error('Invalid refund receipt');
  const payload=JSON.stringify({type:'shared-reservation-refund',bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actorId:actor.id,providerVerified});
  return this.storage.transactionSync(()=>{
   const previous=this.sharedCommandReplay(commandId,payload);if(previous)return previous;
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now);
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0]?.record??'null');
   const receipt=h?.receipts.find(r=>r.reference===paymentReference&&r.purpose==='reservation');
   if(!h?.tracked||h.revision!==expectedRevision||!h.terminal||!b||b.refundStatus!=='pending'||!whole(b.refundDueCents)||amountCents>b.refundDueCents||!receipt||(receipt.method==='square')!==(providerVerified===true))throw Error('Refund obligation unavailable or stale');
   if(h.refunds.filter(r=>r.paymentReference===paymentReference).reduce((n,r)=>n+r.amountCents,0)+amountCents>receipt.amountCents)throw Error('Refund exceeds receipt');
   assertCollectiblePaymentReference(this.sql,reference);
   if(this.sql.exec('SELECT reference FROM shared_payment_refunds WHERE reference=?',reference).toArray().length)throw Error('Refund already recorded');
   const refund={reference,paymentReference,method:receipt.method,amountCents,verified:true};
   this.sql.exec('INSERT INTO shared_payment_refunds VALUES (?,?,?,?)',reference,bookingId,paymentReference,JSON.stringify({refund,actorId:actor.id,nowMs:now}));
   const refundDueCents=b.refundDueCents-amountCents;
   return this.saveSharedCommand(bookingId,commandId,payload,h,{...b,refundDueCents,refundStatus:refundDueCents?'pending':'completed',refundedCents:(b.refundedCents??0)+amountCents},now);
  });
 }
 // Read-only sandbox refund verification. No POST/automatic refund capability.
 async verifySharedSquareRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor},now,{accessToken,locationId,apiVersion,fetcher=fetch,clock=Date.now}={}){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(this.sql.exec("SELECT refund_key FROM shared_refund_attempts WHERE booking_id=? AND state!='APPLIED'",bookingId).toArray().length)throw Error('Resolve pending shared Square refund first');
  const live=this.env.EXCURSION_ENVIRONMENT==='production';
  if(live)locationId=this.env.SQUARE_LIVE_LOCATION_ID;
  if(![locationId,reference,paymentReference,...(live?[]:[accessToken,apiVersion])].every(nonempty)||!whole(amountCents)||amountCents===0)throw Error('Invalid refund verification');
  const checkout=this.sql.exec("SELECT * FROM shared_square_checkouts WHERE booking_id=? AND reference=? AND state IN ('applied','late','refunded_late')",bookingId,paymentReference).toArray()[0];
  if(!checkout||JSON.parse(checkout.checkout).locationId!==locationId)throw Error('Refund payment identity mismatch');
  if(live){
   const r=await createLiveRefundAdapter({env:this.env,fetcher}).readSharedRefund(reference,{paymentId:paymentReference,amountCents});
   if(!r.verified)throw Error('Refund not verified');
   if(checkout.state!=='applied')return this.applyVerifiedLateSquareRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor},clock());
   return this.applySharedReservationRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor,providerVerified:true},clock());
  }
  const response=await fetcher('https://connect.squareupsandbox.com/v2/refunds/'+encodeURIComponent(reference),{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+accessToken,'Square-Version':apiVersion}});
  if(!response.ok)throw Error('Refund not verified');
  const data=await response.json(),r=data.refund;
  if(data.errors?.length||r?.id!==reference||r.payment_id!==paymentReference||r.location_id!==locationId||r.amount_money?.amount!==amountCents||r.amount_money?.currency!=='USD'||r.status!=='COMPLETED'||r.unlinked===true)throw Error('Refund not verified');
  if(checkout.state!=='applied')return this.applyVerifiedLateSquareRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor},clock());
  return this.applySharedReservationRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor,providerVerified:true},clock());
 }
 // A late verified receipt is not applied as fare and is separately
 // refunded in place. It never modifies the booking's paid/refunded totals.
 applyVerifiedLateSquareRefund({bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actor},now){
  this.assertSharedManual(actor,bookingId,commandId,expectedRevision,now);
  if(!nonempty(reference)||!nonempty(paymentReference)||!whole(amountCents)||!amountCents)throw Error('Invalid late refund');
  const payload=JSON.stringify({type:'late-square-refund',bookingId,commandId,expectedRevision,paymentReference,reference,amountCents,actorId:actor.id});
  return this.storage.transactionSync(()=>{
   const previous=this.sharedCommandReplay(commandId,payload);if(previous)return previous;
   const h=readCoordinatorPaymentHistory(this.sql,bookingId,now),p=this.sql.exec("SELECT * FROM shared_square_checkouts WHERE booking_id=? AND reference=? AND state='late'",bookingId,paymentReference).toArray()[0];
   if(!h?.tracked||h.revision!==expectedRevision||!p)throw Error('Late refund unavailable or stale');
   const before=h.lateRefunds.filter(r=>r.paymentReference===paymentReference).reduce((n,r)=>n+r.amountCents,0),total=JSON.parse(p.intent).amountCents;
   if(amountCents>total-before)throw Error('Refund exceeds receipt');
   assertCollectiblePaymentReference(this.sql,reference);
   const refund={reference,paymentReference,method:'square',amountCents,verified:true};
   this.sql.exec('INSERT INTO shared_payment_refunds VALUES (?,?,?,?)',reference,bookingId,paymentReference,JSON.stringify({refund,late:true,actorId:actor.id,nowMs:now}));
   const remaining=total-before-amountCents;
   if(!remaining)this.sql.exec("UPDATE shared_square_checkouts SET state='refunded_late' WHERE attempt_id=?",p.attempt_id);
   const b=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0].record);
   const result={...this.saveSharedCommand(bookingId,commandId,payload,h,b,now),lateRefundRemainingCents:remaining};
   this.sql.exec('UPDATE booking_commands SET result=? WHERE command_id=?',JSON.stringify(result),commandId);return result;
  });
 }
 // Internal refund eligibility resolver. Square refunds only; alternate payment
 // methods require administrative review outside this adapter.
 refundObligation(bookingId){
  const saved=this.paymentIntents.get(bookingId,'reservation'),hosted=this.hostedCheckout.get(bookingId);
  if(saved&&hosted)return null;
  const paid=hosted?{state:hosted.state,intent:hosted.intent,reference:hosted.paymentReference}:saved;
  if(paid?.state!=='verified'||paid.intent.amountCents!==6000)return null;
  const disposition=this.sql.exec('SELECT * FROM reservation_payment_dispositions WHERE booking_id=?',bookingId).toArray()[0];
  if(!disposition||disposition.reference!==paid.reference)return null;
  const row=this.sql.exec('SELECT * FROM booking_state WHERE id=?',bookingId).toArray()[0];
  const b=row?JSON.parse(row.record):null;
  if(!b)return null;
  const failed=disposition.disposition==='refund_pending'&&b.refundStatus!=='completed';
  const cancelled=disposition.disposition==='confirmed'&&b.status==='cancelled'&&b.paymentMethod==='square'&&b.reservationReference===paid.reference&&b.refundDueCents===6000&&b.refundStatus==='pending';
  return failed||cancelled?{bookingId,paymentId:paid.reference,amountCents:6000,authorized:true}:null;
 }
 // Called only inside the transaction that creates the refund obligation.
 enqueueRefund(bookingId,paymentId){
  this.sql.exec("INSERT INTO refund_queue VALUES (?,?,'pending') ON CONFLICT(booking_id) DO NOTHING",bookingId,paymentId);
 }
 // Internal only: synchronize a provider-verified durable refund record.
 completeQueuedRefund(bookingId,paymentId){
  return this.storage.transactionSync(()=>{
   const q=this.sql.exec('SELECT * FROM refund_queue WHERE booking_id=?',bookingId).toArray()[0];
   const refund=this.sql.exec('SELECT * FROM reservation_refunds WHERE payment_id=?',paymentId).toArray()[0];
   if(!q||q.payment_id!==paymentId||refund?.booking_id!==bookingId||refund.state!=='COMPLETED'||!nonempty(refund.refund_ref))throw Error('Verified refund required');
   if(q.state==='completed')return {ok:true};
   const obligation=this.refundObligation(bookingId);
   if(!obligation||obligation.paymentId!==paymentId)throw Error('Refund obligation mismatch');
   const row=this.sql.exec('SELECT * FROM booking_state WHERE id=?',bookingId).toArray()[0];
   const booking=JSON.parse(row.record);
   // A failed confirmation may have left an awaiting-payment booking. Never
   // present a refunded reservation as payable or eligible for confirmation.
   const next={...booking,status:booking.status==='awaiting_payment'?'cancelled':booking.status,refundDueCents:0,refundStatus:'completed',refundedCents:6000};
   if(booking.status==='awaiting_payment'){
    this.sql.exec("DELETE FROM reservations WHERE id=? AND state='hold'",bookingId);
   }
   const revision=row.revision+1,record=JSON.stringify(next);
   this.sql.exec('UPDATE booking_state SET revision=?,record=? WHERE id=?',revision,record,bookingId);
   this.sql.exec('INSERT INTO booking_projection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',bookingId,revision,record);
   this.sql.exec("UPDATE reservation_payment_dispositions SET disposition='refunded' WHERE booking_id=? AND disposition='refund_pending'",bookingId);
   this.sql.exec("UPDATE refund_queue SET state='completed' WHERE booking_id=?",bookingId);
   this.noticeOwnedExcursion(bookingId,revision,Date.now());
   return {ok:true};
  });
 }
 // Private RPC: production wrapper must authorize the caller, supply verified quote/profile,
 // and keep rider PII in the coordinator rather than the KV projection.
 reserveStandardRouteBudget(owner,calls){return this.standardRouteBudget.reserve(owner,calls)}
 beginStandardQuote(owner,key,now=Date.now()){return this.standardRouteBudget.begin(owner,key,now)}
 completeStandardQuote(owner,key,token,quote,now=Date.now()){return this.standardRouteBudget.complete(owner,key,token,quote,now)}
 async importLegacyStandardSnapshot(plan,now=Date.now()){
  if(this.env.BOOKING_PROJECTION_KV)await this.scheduleProjection();
  const result=this.standardRiders.importLegacySnapshot(plan,now);
  if(this.env.BOOKING_PROJECTION_KV){try{await this.flushProjection()}catch{}}
  return result;
 }
 editDriverStandard(actor,command,now=Date.now(),verifiedContactOwner=null){return this.standardRiders.editDriver(actor,command,now,verifiedContactOwner)}
 findManualStandard(actor,bookingId,draftHash){return this.standardRiders.findManual(actor,bookingId,draftHash)}
 createManualStandard(actor,owner,draftHash,booking){return this.standardRiders.createManual(actor,owner,draftHash,booking)}
 findStandardRequest(owner,key,hash){return this.standardRiders.findRequest(owner,key,hash)}
 createOwnedStandard(owner,key,hash,booking){return this.standardRiders.createOwned(owner,key,hash,booking)}
 readOwnedStandard(owner,id){return this.standardRiders.readOwned(owner,id)}
 listOwnedStandard(owner){return this.standardRiders.listOwned(owner)}
 readDriverStandard(actor,id){return this.standardRiders.readDriver(actor,id)}
 listDriverStandard(actor){return this.standardRiders.listDriver(actor)}
 standardHistoryNeedsReview(id,now=Date.now()){
  try{
   const row=this.sql.exec('SELECT record FROM booking_state WHERE id=?',id).toArray()[0];
   if(!row)return false; // unaccepted or legacy history has no canonical collection obligation
   const b=JSON.parse(row.record);
   if(b.payerKind==='venue')return b.status==='completed'&&this.sql.exec('SELECT state FROM venue_invoice_allocations WHERE booking_id=?',id).toArray()[0]?.state!=='paid';
   const h=readCoordinatorPaymentHistory(this.sql,id,now);
   if(readAlternatePaymentApproval(this.sql,id)||this.sql.exec("SELECT refund_key FROM shared_refund_attempts WHERE booking_id=? AND state!='APPLIED'",id).toArray().length)return true;
   if(!h?.tracked)return !!(this.paymentAttempts.get(id)||this.paymentIntents.get(id,'reservation')||this.paymentIntents.get(id,'balance')||this.hostedCheckout.get(id)||this.hostedBalance.get(id)||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',id).toArray().length); // legacy dispatch-only, no unresolved provider claim
   if(h.reviewRequired||h.unappliedSquareCents!==0||b.refundStatus==='pending'||(b.refundDueCents??0)>0)return true;
   return b.status==='completed'?h.summary.balanceCents!==0:b.status==='cancelled'?false:true;
  }catch{return true}
 }
 async cancelOwnedStandard(owner,id,now=Date.now()){
  if(this.env.BOOKING_PROJECTION_KV)await this.scheduleProjection();
  const result=this.standardRiders.cancelOwned(owner,id,now);
  if(result.status==='cancelled'&&this.env.BOOKING_PROJECTION_KV){try{await this.flushProjection()}catch{}}
  return result;
 }
 async transitionDriverStandard(actor,c,now=Date.now(),trustedVenue){
  if(this.env.BOOKING_PROJECTION_KV)await this.scheduleProjection();
  const result=this.standardRiders.transitionDriver(actor,c,now,trustedVenue);
  if(result.status==='updated'&&this.env.BOOKING_PROJECTION_KV){try{await this.flushProjection()}catch{}}
  return result;
 }
 // Private only: ownership is created atomically with a new booking, never
 // inferred from historical client claims or changed by later lifecycle commands.
 executeForRider(c,actor,now){
  if(actor?.role!=='rider'||!nonempty(actor.id)||actor.id.trim()!==actor.id||c?.action!=='request'||c.expectedRevision!==0||!nonempty(c.id)||!nonempty(c.commandId))return {ok:false,error:'invalid rider request'};
  return this.storage.transactionSync(()=>{
   if(this.standardRiders.isManaged(c.id))return {ok:false,error:'booking unavailable'};
   const existing=this.sql.exec('SELECT rider_id FROM booking_rider_owners WHERE booking_id=?',c.id).toArray()[0];
   const booking=this.sql.exec('SELECT id FROM booking_state WHERE id=?',c.id).toArray()[0];
   if((booking&&!existing)||(existing&&(!booking||existing.rider_id!==actor.id)))return {ok:false,error:'booking unavailable'};
   const result=this.commit(c,now);
   if(result.ok&&!existing){this.sql.exec('INSERT INTO booking_rider_owners VALUES (?,?)',c.id,actor.id);this.notice('excursion:'+c.id+':request','admin_driver_live','driver_request',now);}
   return result;
  });
 }
 readOwnedContext(id,actor){
  if(!nonempty(id)||actor?.role!=='rider'||!nonempty(actor.id))return null;
  if(this.standardRiders.isManaged(id)){
   if(!this.standardRiders.readOwned(actor.id,id))return null;
   const row=this.sql.exec('SELECT record FROM booking_state WHERE id=?',id).toArray()[0];return row?{booking:JSON.parse(row.record),riderId:actor.id}:null;
  }
  const owner=this.sql.exec('SELECT rider_id FROM booking_rider_owners WHERE booking_id=?',id).toArray()[0];
  if(owner?.rider_id!==actor.id)return null;
  const row=this.sql.exec('SELECT record FROM booking_state WHERE id=?',id).toArray()[0];
  return row?{booking:JSON.parse(row.record),riderId:owner.rider_id}:null;
 }
 // Owner-assisted requests are distinct from rider-authenticated submissions.
 // Production remains disabled until both explicit owner-create gates and existing prerequisites pass.
 assertManualExcursionActor(actor,id,hash){
  if(!manualExcursionActorAuthorized(actor,this.env)||!/^excursion-manual-[a-f0-9]{64}$/.test(id)||!(/^[a-f0-9]{64}$/.test(hash)))throw Error('Manual excursion unavailable');
 }
 findManualExcursion(actor,id,hash){
  this.assertManualExcursionActor(actor,id,hash);
  const record=this.sql.exec('SELECT * FROM owner_excursion_requests WHERE booking_id=?',id).toArray()[0];
  const booking=this.sql.exec('SELECT id FROM booking_state WHERE id=?',id).toArray()[0];
  const link=this.sql.exec('SELECT rider_id FROM booking_rider_owners WHERE booking_id=?',id).toArray()[0];
  if(!record)return booking||link||this.standardRiders.isManaged(id)||this.sql.exec('SELECT booking_id FROM owner_excursion_closed_attempts WHERE booking_id=?',id).toArray().length?{status:'conflict'}:null;
  if(record.owner_id!==actor.id||record.request_hash!==hash||link?.rider_id!==record.rider_id||!booking||this.standardRiders.isManaged(id))return {status:'conflict'};
  return JSON.parse(record.result);
 }
 // Resolve an interrupted owner request without storing the itinerary or phone in the browser.
 // If no booking exists, fence this exact request before allowing a fresh submission.
 recoverManualExcursion(actor,id){
  if(!manualExcursionActorAuthorized(actor,this.env)||!/^excursion-manual-[a-f0-9]{64}$/.test(id))throw Error('Manual excursion unavailable');
  return this.storage.transactionSync(()=>{
   const record=this.sql.exec('SELECT * FROM owner_excursion_requests WHERE booking_id=?',id).toArray()[0];
   const booking=this.sql.exec('SELECT id FROM booking_state WHERE id=?',id).toArray()[0];
   const link=this.sql.exec('SELECT rider_id FROM booking_rider_owners WHERE booking_id=?',id).toArray()[0];
   if(record){if(record.owner_id!==actor.id||!booking||link?.rider_id!==record.rider_id||this.standardRiders.isManaged(id))return {status:'conflict'};return JSON.parse(record.result)}
   if(booking||link||this.standardRiders.isManaged(id))return {status:'conflict'};
   const closed=this.sql.exec('SELECT owner_id FROM owner_excursion_closed_attempts WHERE booking_id=?',id).toArray()[0];
   if(closed&&closed.owner_id!==actor.id)return {status:'conflict'};
   if(!closed)this.sql.exec('INSERT INTO owner_excursion_closed_attempts VALUES (?,?)',id,actor.id);
   return {status:'closed_uncreated'};
  });
 }
 createManualExcursion(actor,riderId,hash,c,consent,now=Date.now()){
  this.assertManualExcursionActor(actor,c?.id,hash);
  if(typeof riderId!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(riderId)||c.action!=='request'||c.commandId!==c.id+'-request'||c.expectedRevision!==0||!whole(now))throw Error('Invalid owner excursion');
  return this.storage.transactionSync(()=>{
   const prior=this.findManualExcursion(actor,c.id,hash);if(prior)return prior;
   const d=c.input,e=consent?.estimate;
   if(d?.acknowledged!==true||typeof d.highDemand!=='boolean'||![0,1000,2000].includes(d.pickupFeeCents)||!whole(d.pickupMs)||d.pickupMs<=now||!whole(d.durationMinutes)||d.durationMinutes>1440||d.durationMinutes%15!==0||!['verbal','written','in_person'].includes(consent?.method)||e?.policyVersion!==POLICY.version)throw Error('Reviewed consent and verified quote required');
   const q=riderPreview(d,{highDemand:d.highDemand,pickupFeeCents:d.pickupFeeCents,nowMs:now});
   if(e.estimatedTotalCents!==q.estimatedTotalCents||e.minimumMinutes!==q.minimumMinutes||e.pickupFeeCents!==q.pickupFeeCents)throw Error('Consent quote changed');
   const result=this.commit(c,now);
   if(!result.ok)return {status:'conflict'};
   this.sql.exec('INSERT INTO booking_rider_owners VALUES (?,?)',c.id,riderId);
   const response={status:'requested',bookingId:c.id,revision:result.revision,estimate:{...e,reservationCents:q.reservationCents,estimatedAfterReservationCents:q.estimatedAfterReservationCents,hourlyCents:q.hourlyCents}};
   this.sql.exec('INSERT INTO owner_excursion_requests VALUES (?,?,?,?,?,?,?)',c.id,actor.id,riderId,hash,JSON.stringify({method:consent.method,estimate:e}),now,JSON.stringify(response));
   // Owner already knows about this request; no extra driver-request notification.
   return response;
  });
 }
 // Read-only private projections. Upstream authenticates the owner or guarded rider.
 executeGeneralRiderRequest(c,actor,now=Date.now()){
  if(c?.action!=='request'||c.input?.acknowledged!==true||!whole(now)||!whole(c.input.pickupMs)||c.input.pickupMs<=now)return {ok:false,error:'invalid request'};
  return this.executeForRider(c,actor,now);
 }
 executeOwnerExcursionReview(c,actor,{holdMinutes,bufferMinutes}={},now=Date.now()){
  if(actor?.role!=='owner'||!nonempty(actor.id)||!nonempty(c?.id)||!nonempty(c.commandId)||!whole(c.expectedRevision)||!['approve','decline','renew'].includes(c.action)||!whole(now)||!whole(holdMinutes)||holdMinutes<1||holdMinutes>180||!whole(bufferMinutes)||bufferMinutes>120||(c.action==='approve'&&(c.reviewed!==true||!whole(c.repositionMinutes)||c.repositionMinutes>180)))return {ok:false,error:'invalid review'};
  const command={id:c.id,action:c.action==='renew'?'renew':c.action==='approve'?'approve':'cancel',commandId:c.commandId,expectedRevision:c.expectedRevision,input:c.action==='renew'?{holdMinutes}:c.action==='approve'?{holdMinutes,repositionMinutes:c.repositionMinutes,bufferMinutes}:{reason:'driver'}};
  return this.storage.transactionSync(()=>{
   if(this.standardRiders.isManaged(c.id))return {ok:false,error:'review unavailable'};
   const previous=this.sql.exec('SELECT * FROM booking_commands WHERE command_id=?',c.commandId).toArray()[0];
   if(previous)return this.commit(command,now);
   const row=this.sql.exec('SELECT record FROM booking_state WHERE id=?',c.id).toArray()[0],old=row?JSON.parse(row.record):null;
   if(!old||old.kind==='standard'||(c.action==='renew'?!this.renewalEligible(old,now):old.status!=='requested')||!whole(old.termsAcknowledgedMs))return {ok:false,error:'request unavailable'};
   return this.commit(command,now);
  });
 }
 // Owner-only correction. Canonical schedule and dispatch lock are updated atomically;
 // deposited/settled terms and verified actual start/end times are never overwritten.
 readOwnerExcursionAmendment(actor,id){
  if(actor?.role!=='owner'||!nonempty(actor.id)||!nonempty(id)||this.standardRiders.isManaged(id))return null;
  const row=this.sql.exec('SELECT revision,record FROM booking_state WHERE id=?',id).toArray()[0];
  if(!row)return null;const booking=JSON.parse(row.record);return booking.kind==='standard'?null:{revision:row.revision,booking};
 }
 readOwnerExcursionContact(actor,id){if(actor?.role!=='owner'||!nonempty(actor.id)||!nonempty(id))return null;const row=this.sql.exec('SELECT name,phone FROM excursion_owner_contact WHERE booking_id=?',id).toArray()[0];return row?{customerName:row.name??'',contactPhone:row.phone??''}:null}
 executeOwnerExcursionAmend(c,actor,pricing,now=Date.now(),verifiedContactOwner=null){
  if(actor?.role!=='owner'||!nonempty(actor.id)||!nonempty(c?.id)||!nonempty(c.commandId)||!whole(c.expectedRevision)||c.action!=='amend'||c.reviewed!==true||!validExcursionPatch(c.patch)||!(c.estimateCents===null||whole(c.estimateCents)))return {ok:false,error:'invalid amendment'};
  const command={id:c.id,action:'owner_excursion_amend',commandId:c.commandId,expectedRevision:c.expectedRevision,input:{patch:c.patch,estimateCents:c.estimateCents,actorId:actor.id}};
  return this.storage.transactionSync(()=>{
   const sql=this.sql,prior=sql.exec('SELECT payload,result FROM booking_commands WHERE command_id=?',c.commandId).toArray()[0];
   if(prior)return prior.payload===JSON.stringify(command)?JSON.parse(prior.result):{ok:false,error:'idempotency conflict'};
   const row=this.readOwnerExcursionAmendment(actor,c.id);if(!row||row.revision!==c.expectedRevision)return {ok:false,error:'stale revision'};
   const old=row.booking,patch=c.patch,terminal=['completed','cancelled','expired','awaiting_balance'].includes(old.status),active=old.status==='active';
   const next={...old,itinerary:{...old.itinerary}};
   const contactChanged=Object.hasOwn(patch,'customerName')||Object.hasOwn(patch,'contactPhone');
   if(Object.hasOwn(patch,'contactPhone')){const link=sql.exec('SELECT rider_id FROM booking_rider_owners WHERE booking_id=?',c.id).toArray()[0];if(!verifiedContactOwner||link?.rider_id!==verifiedContactOwner)return {ok:false,error:'reviewed booking identity required'};}

   for(const k of ['pickup','dropoff','description'])if(Object.hasOwn(patch,k))next.itinerary[k]=patch[k];
   for(const k of ['pickupMs','durationMinutes','passengers'])if(Object.hasOwn(patch,k))next[k]=patch[k];
   const schedule=next.pickupMs!==old.pickupMs||next.durationMinutes!==old.durationMinutes||next.itinerary.pickup!==old.itinerary.pickup;
   if(terminal&&(next.pickupMs!==old.pickupMs||next.durationMinutes!==old.durationMinutes))return {ok:false,error:'historical billing time requires reconciliation'};
   if(active&&next.pickupMs!==old.pickupMs)return {ok:false,error:'actual start time is immutable'};
   if((terminal||active||!schedule)&&next.durationMinutes<old.minimum)return {ok:false,error:'minimum duration'};
   let lock;
   if(Object.hasOwn(patch,'status')){
    if(Object.keys(patch).length!==1)return {ok:false,error:'status correction must be separate'};
    if(patch.status==='confirmed'&&active&&!old.finalFare&&!old.endMs&&!old.refundStatus){
     next.status='confirmed';delete next.startMs;delete next.driverPresentMs;delete next.timingMode;
     lock={action:'correct_active_to_confirmed',id:c.id};
    }else if(patch.status==='requested'&&['cancelled','expired'].includes(old.status)&&old.pickupMs>now&&old.paidCents===0&&!old.finalFare&&!old.refundDueCents&&noVenueTenderEvidence(sql,c.id)&&!this.paymentAttempts.get(c.id)&&!sql.exec("SELECT id FROM reservations WHERE id=? AND (state<>'hold' OR expires_ms>?)",c.id,now).toArray().length){
     next.status='requested';for(const field of ['driverApproved','holdExpiresMs','window','cancelReason','refundStatus','refundDueCents','driverPresentMs','timingMode'])delete next[field];
    }else return {ok:false,error:'status or financial history requires review'};
   }else if(!terminal&&!active&&schedule){
    if(!['requested','awaiting_payment','confirmed'].includes(old.status)||next.pickupMs<=now||!pricing||!whole(pricing.pickupFeeCents)||![60,120].includes(pricing.minimumMinutes)||!whole(pricing.pickupTravelMinutes)||pricing.pickupTravelMinutes>180||next.durationMinutes<pricing.minimumMinutes)return {ok:false,error:'verified future schedule required'};
    if(old.status!=='requested'&&(pricing.pickupFeeCents!==old.pickupFeeCents||pricing.minimumMinutes!==old.minimum))return {ok:false,error:'existing financial terms require reconciliation'};
    if(old.status==='awaiting_payment'&&(!noVenueTenderEvidence(sql,c.id)||this.paymentAttempts.get(c.id)))return {ok:false,error:'payment attempt requires review'};
    next.pickupFeeCents=pricing.pickupFeeCents;next.minimum=pricing.minimumMinutes;
    const estimate=excursionQuote({elapsedMs:next.durationMinutes*60000,minimum:next.minimum,pickupFeeCents:next.pickupFeeCents}).totalCents;
    if(c.estimateCents!==estimate)return {status:'quote_changed',estimateCents:estimate};
    if(old.status!=='requested'){
     // Keep original hold expiration and refuse to invalidate any existing payment.
     const bufferMs=old.window.endMs-old.pickupMs-old.durationMinutes*60000;
     if(!whole(bufferMs)||bufferMs%60000)return {ok:false,error:'existing window requires review'};
     next.window=protectedWindow({...next,repositionMinutes:pricing.pickupTravelMinutes,bufferMinutes:bufferMs/60000});
     if(next.window.startMs<now)return {ok:false,error:'positioning time already passed'};
     if(old.status==='awaiting_payment'){next.holdExpiresMs=Math.min(old.holdExpiresMs,next.pickupMs);lock={action:'reschedule_hold',id:c.id,...next.window,bufferMs,expiresMs:next.holdExpiresMs};}
     else{if(old.driverPresentMs!==undefined)return {ok:false,error:'arrival already recorded'};lock={action:'reschedule',id:c.id,...next.window,bufferMs};}
    }
   }else if(active&&next.durationMinutes!==old.durationMinutes){
    if(next.durationMinutes<old.durationMinutes||!old.window||!whole(old.window.endMs))return {ok:false,error:'active duration cannot reduce reserved protection'};
    const estimate=excursionQuote({elapsedMs:next.durationMinutes*60000,minimum:next.minimum,pickupFeeCents:next.pickupFeeCents}).totalCents;
    if(c.estimateCents!==estimate)return {status:'quote_changed',estimateCents:estimate};
    const endMs=old.window.endMs+(next.durationMinutes-old.durationMinutes)*60000;
    if(!whole(endMs)||endMs<=now)return {ok:false,error:'verified extension required'};
    next.window={...old.window,endMs};lock={action:'extend',id:c.id,endMs};
   }
   if(lock){const result=super.apply(lock,now,{ownerCorrection:true});if(!result.ok)return result;}
   const revision=row.revision+1,result={ok:true,revision};
   sql.exec('INSERT INTO excursion_owner_amendments VALUES (?,?,?,?,?)',c.id,row.revision,actor.id,now,JSON.stringify(old));
   if(contactChanged){const previous=this.readOwnerExcursionContact(actor,c.id);sql.exec('INSERT INTO excursion_contact_amendments VALUES (?,?,?,?,?)',c.id,row.revision,actor.id,now,previous?JSON.stringify(previous):null);sql.exec('INSERT INTO excursion_owner_contact VALUES (?,?,?) ON CONFLICT(booking_id) DO UPDATE SET name=excluded.name,phone=excluded.phone',c.id,patch.customerName??previous?.customerName??null,patch.contactPhone??previous?.contactPhone??null);}

   sql.exec('UPDATE booking_state SET revision=?,record=? WHERE id=?',revision,JSON.stringify(next),c.id);
   sql.exec('INSERT INTO booking_projection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',c.id,revision,JSON.stringify(next));
   sql.exec('INSERT INTO booking_commands VALUES (?,?,?)',c.commandId,JSON.stringify(command),JSON.stringify(result));
   if(!terminal||next.status==='requested')this.noticeOwnedExcursion(c.id,revision,now,'update');return result;
  });
 }
 renewalEligible(b,now){
  if(!b||b.kind==='standard'||!['awaiting_payment','expired'].includes(b.status)||b.driverApproved!==true||!whole(b.holdExpiresMs)||now<b.holdExpiresMs||now>=b.pickupMs||b.paidCents!==0||!b.window||!whole(b.window.startMs)||!whole(b.window.endMs)||b.window.startMs<now||readAlternatePaymentApproval(this.sql,b.id))return false;
  try{const h=readCoordinatorPaymentHistory(this.sql,b.id,now);return !!h?.tracked&&!h.reviewRequired&&h.summary.grossCollectedCents===0&&h.unappliedSquareCents===0&&h.refunds.length===0&&h.lateRefunds.length===0}catch{return false}
 }
 // Cancellation uses the authenticated actor and canonical clock; no client refund amount.
 executeExcursionCancellation(c,actor,now=Date.now()){
  if(!['rider','owner'].includes(actor?.role)||!nonempty(actor.id)||!nonempty(c?.id)||!nonempty(c.commandId)||!whole(c.expectedRevision)||!whole(now))return {ok:false,error:'invalid cancellation'};
  const command={id:c.id,action:'cancel',commandId:c.commandId,expectedRevision:c.expectedRevision,input:{reason:actor.role==='rider'?'rider':'driver'}};
  return this.storage.transactionSync(()=>{
   if(this.standardRiders.isManaged(c.id)||(actor.role==='rider'&&!this.readOwnedContext(c.id,actor)))return {ok:false,error:'booking unavailable'};
   const row=this.sql.exec('SELECT record FROM booking_state WHERE id=?',c.id).toArray()[0],old=row?JSON.parse(row.record):null;
   if(!old||old.kind==='standard')return {ok:false,error:'booking unavailable'};
   return this.commit(command,now);
  });
 }
 // Presentation-only classification. Missing or contradictory evidence is
 // intentionally treated as actionable, never as a settled history entry.
 excursionPaymentClear(b,now){
  if(!['completed','cancelled','expired'].includes(b.status)&&!(b.status==='awaiting_payment'&&whole(b.holdExpiresMs)&&now>=b.holdExpiresMs))return false;
  try{
   const h=readCoordinatorPaymentHistory(this.sql,b.id,now);
   const saved=this.paymentAttempts.get(b.id);
   if(!h?.tracked||h.reviewRequired||h.unappliedSquareCents!==0||readAlternatePaymentApproval(this.sql,b.id)||(saved&&saved.state!=='confirmed')||this.sql.exec("SELECT refund_key FROM shared_refund_attempts WHERE booking_id=? AND state!='APPLIED'",b.id).toArray().length)return false;
   if(b.status==='completed')return h.summary.balanceCents===0;
   if(b.status==='cancelled')return ['not_required','completed'].includes(b.refundStatus)&&(b.refundDueCents??0)===0;
   if(b.status==='expired'||(b.status==='awaiting_payment'&&now>=b.holdExpiresMs))return b.paidCents===0&&h.summary.grossCollectedCents===0;
   return false;
  }catch{return false}
 }
 excursionPresentation(b,revision,now){
  return {...excursionView(b,revision,now),paymentReviewRequired:!this.excursionPaymentClear(b,now)};
 }
 // Private advisory inventory derives from the same authoritative lock as mutations.
 readPrivateDispatchSlots(actor,now=Date.now()){
  if(actor?.role!=='owner'||!nonempty(actor.id)||!whole(now))return null;
  const rows=this.sql.exec("SELECT r.id,r.start_ms,r.end_ms,r.state,r.buffer_ms,b.record FROM reservations r LEFT JOIN booking_state b ON b.id=r.id WHERE (r.state<>'hold' OR r.expires_ms>?) AND (r.state<>'buffer' OR r.end_ms>?) ORDER BY r.start_ms,r.id LIMIT 201",now,now).toArray();
  if(rows.length>200)return null;
  return rows.map(r=>{
   const b=r.record?JSON.parse(r.record):null;
   if(!b||b.id!==r.id||!whole(r.start_ms)||!whole(r.end_ms)||r.end_ms<=r.start_ms||!['hold','confirmed','active','buffer'].includes(r.state))throw Error('Invalid dispatch protection');
   const excursion=b.kind!=='standard';
   if(excursion&&r.state!=='buffer'&&(!nonempty(b.itinerary?.pickup)||!nonempty(b.itinerary?.dropoff)||!whole(b.pickupMs)||!whole(b.durationMinutes)||b.durationMinutes===0))throw Error('Invalid excursion interval');
   return {id:r.id,startMs:r.start_ms,endMs:r.end_ms,state:r.state,kind:excursion?'excursion':'standard',...(excursion&&r.state!=='buffer'?{pickup:b.itinerary.pickup,dropoff:b.itinerary.dropoff,pickupMs:b.pickupMs,durationMinutes:b.durationMinutes}:{})};
  });
 }
 readOperationalBoard(actor,now=Date.now()){
  if(actor?.role!=='owner'||!nonempty(actor.id)||!whole(now))return null;
  const rows=this.sql.exec("SELECT revision,record FROM booking_state WHERE COALESCE(json_extract(record,'$.kind'),'excursion')<>'standard' AND json_extract(record,'$.status') IN ('requested','awaiting_payment','confirmed','active','awaiting_balance','expired') AND (json_extract(record,'$.status')<>'expired' OR json_extract(record,'$.pickupMs')>?) ORDER BY json_extract(record,'$.pickupMs'),id LIMIT 50",now).toArray();
  // Keep the existing active inventory separate: legacy conflict readers must
  // never treat archived records as active scheduling conflicts.
  const history=this.sql.exec("SELECT revision,record FROM booking_state WHERE COALESCE(json_extract(record,'$.kind'),'excursion')<>'standard' AND json_extract(record,'$.status') IN ('completed','cancelled') ORDER BY json_extract(record,'$.pickupMs') DESC,id LIMIT 50").toArray();
  return {serverNowMs:now,history:history.map(row=>{const b=JSON.parse(row.record);return {...this.excursionPresentation(b,row.revision,now),...this.readOwnerExcursionContact(actor,b.id)}}),bookings:rows.map(row=>{const b=JSON.parse(row.record);return {...this.excursionPresentation(b,row.revision,now),...this.readOwnerExcursionContact(actor,b.id),...(this.renewalEligible(b,now)?{renewalAvailable:true}:{})}}),...(notificationsEnabled(this.env)?{notificationSummary:this.notices.summary(now),cancellationNotices:this.notices.recentCancellations(now),standardNotices:this.notices.recentStandardUpdates(now)}:{})};
 }
 readOwnedExcursions(actor,now=Date.now()){
  if(actor?.role!=='rider'||!nonempty(actor.id)||!whole(now))return null;
  const rows=this.sql.exec("SELECT b.id,b.revision,b.record FROM booking_rider_owners o JOIN booking_state b ON b.id=o.booking_id WHERE o.rider_id=? AND COALESCE(json_extract(b.record,'$.kind'),'excursion')<>'standard' ORDER BY json_extract(b.record,'$.pickupMs') DESC,b.id LIMIT 50",actor.id).toArray();
  return {serverNowMs:now,bookings:rows.map(row=>{const view=this.excursionPresentation(JSON.parse(row.record),row.revision,now);const approval=readAlternatePaymentApproval(this.sql,row.id);if(!approval)return view;return {...view,alternatePayment:alternatePaymentProjection(approval,alternateApprovalEnabled(this.env)?readCoordinatorPaymentHistory(this.sql,row.id,now):null,now,{destinations:alternatePaymentDestinations(this.env)??{}})};})};
 }
 // Private operational timing boundary. Upstream must authenticate the operator
 // and authorize this exact booking; no browser-provided timestamps are accepted.
 executeOperationalTiming(c,actor,now=Date.now()){
  if(!c||!['arrive','start','finish','no_show'].includes(c.action)||!nonempty(c.id)||!nonempty(c.commandId)||!whole(c.expectedRevision)||!whole(now)||!nonempty(actor?.id)||!['owner','admin','driver'].includes(actor?.role)||Object.keys(c).some(k=>!['action','id','commandId','expectedRevision'].includes(k)))return {ok:false,error:'invalid timing command'};
  return this.storage.transactionSync(()=>this.commit({id:c.id,action:'operational_'+c.action,commandId:c.commandId,expectedRevision:c.expectedRevision,input:{operatorId:actor.id}},now));
 }
 execute(c,now){
  if(!c||['renew','standard_reopen','standard_extend_active','standard_correct_confirmed','standard_correct_terms','standard_correct_venue_fare'].includes(c.action)||String(c.action).startsWith('operational_')||!nonempty(c.id)||!nonempty(c.commandId)||!Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<0)return {ok:false,error:'invalid command'};
  return this.storage.transactionSync(()=>{
   if(this.standardRiders.isManaged(c.id))return {ok:false,error:'dedicated standard booking transition required'};
   if(c.action==='confirm'&&(c.input?.payment?.hostedCheckoutVerified===true||this.hostedCheckout.get(c.id)||this.paymentAttempts.get(c.id)||this.paymentIntents.get(c.id,'reservation')))return {ok:false,error:'dedicated financial operation required'};
   if(c.action==='settle'&&(this.hostedBalance.get(c.id)||this.paymentIntents.get(c.id,'balance')))return {ok:false,error:'dedicated financial operation required'};
   if(['confirm','settle'].includes(c.action)&&this.sql.exec('SELECT rider_id FROM booking_rider_owners WHERE booking_id=?',c.id).toArray().length)return {ok:false,error:'dedicated financial operation required'};
   return this.commit(c,now);
  });
 }
 commit(c,now,provider=null,options={}){
  const sql=this.sql, fail=error=>({ok:false,error});
  const payload=JSON.stringify(c);
  const previous=sql.exec('SELECT * FROM booking_commands WHERE command_id=?',c.commandId).toArray()[0];
  if(previous)return previous.payload===payload?JSON.parse(previous.result):fail('idempotency key reused');
  const row=sql.exec('SELECT * FROM booking_state WHERE id=?',c.id).toArray()[0];
  if((row?.revision||0)!==c.expectedRevision)return fail('stale revision');
  const old=row?JSON.parse(row.record):null;
  let next,lock;
  const input=c.input||{};
  try{
   if(c.action==='standard_reconcile_venue'){
    if(old||c.expectedRevision!==0||options.ownerVenueReconciliation!==true||!this.standardRiders.isManaged(c.id)||!whole(input.fareCents)||input.fareCents===0||input.serviceDate!==centralServiceDate(now)||!nonempty(input.verifiedBy)||Object.keys(input).sort().join(',')!=='fareCents,serviceDate,verifiedBy'||sql.exec('SELECT id FROM reservations WHERE id=?',c.id).toArray().length)return fail('invalid historical venue completion');
    next={id:c.id,kind:'standard',status:'completed',payerKind:'venue',fareCents:input.fareCents,paidCents:0,paymentStatus:'venue_balance_due',finalFare:paymentQuote({rideKind:'standard',fareCents:input.fareCents}),historicalCompletion:{serviceDate:input.serviceDate,reconciledAt:now,verifiedBy:input.verifiedBy}};
   }else if(c.action==='standard_reserve'){
    if(old)return fail('booking exists');
    const {startMs,endMs,bufferMs}=input;
    if(![startMs,endMs,bufferMs].every(whole))return fail('invalid standard window');
    next={id:c.id,kind:'standard',status:'confirmed',window:{startMs,endMs},bufferMs};
    // Optional financial terms preserve legacy dispatch-only records.
    if(input.payerKind!==undefined){
     if(input.payerKind!=='venue'||options.ownerVenueApproved!==true||!whole(input.fareCents)||input.fareCents===0||input.paymentMethod!==undefined)return fail('invalid venue payer');
     next={...next,payerKind:'venue',fareCents:input.fareCents,paymentStatus:'not_due',paidCents:0};
    }else if(input.fareCents!==undefined){
     if(!whole(input.fareCents)||!['square','cash','cash_app','venmo'].includes(input.paymentMethod))return fail('invalid standard fare or payment method');
     next={...next,fareCents:input.fareCents,paymentMethod:input.paymentMethod,paymentStatus:'not_due',paidCents:0};
    }
    lock={action:'reserve',id:c.id,startMs,endMs,bufferMs};
   }else if(old?.kind==='standard'){
    if(c.action==='standard_correct_venue_fare'){
     const fareCents=input.fareCents;
     if(options.ownerVenueFareCorrection!==true||!this.standardRiders.isManaged(c.id)||old.payerKind!=='venue'||!['confirmed','active','completed'].includes(old.status)||old.paidCents!==0||!whole(fareCents)||fareCents===0||!noVenueTenderEvidence(sql,c.id)||this.paymentAttempts.get(c.id))return fail('venue financial review required');
     next={...old,fareCents};if(old.status==='completed')next.finalFare=paymentQuote({rideKind:'standard',fareCents});
    }else if(c.action==='standard_correct_terms'){
     const fareCents=input.fareCents??old.fareCents,paymentMethod=input.paymentMethod??old.paymentMethod;
     if(options.ownerCorrection!==true||!this.standardRiders.isManaged(c.id)||old.payerKind==='venue'||old.sharedPaymentVersion||(old.paidCents??0)>0||(old.reservationRequiredCents??0)>0||old.refundStatus||!noVenueTenderEvidence(sql,c.id)||this.paymentAttempts.get(c.id)||!whole(fareCents)||!['square','cash','cash_app','venmo'].includes(paymentMethod))return fail('financial reconciliation required');
     next={...old,fareCents,paymentMethod};
     if(old.status==='completed'){next.finalFare=paymentQuote({rideKind:'standard',fareCents});next.paymentStatus=fareCents===0?'paid':'awaiting_payment';}
    }else if(c.action==='standard_reopen'){
     const {startMs,endMs,bufferMs}=input;
     if(options.ownerCorrection!==true||!this.standardRiders.isManaged(c.id)||!noVenueTenderEvidence(sql,c.id)||this.paymentAttempts.get(c.id)||!['completed','cancelled'].includes(old.status)||old.payerKind==='venue'||old.sharedPaymentVersion||(old.paidCents??0)>0||(old.reservationRequiredCents??0)>0||old.refundStatus||this.paymentIntents.get(c.id,'balance')||this.paymentIntents.get(c.id,'reservation')||this.hostedBalance.get(c.id)||this.hostedCheckout.get(c.id)||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',c.id).toArray().length||![startMs,endMs,bufferMs].every(whole))return fail('reopening requires financial review');
     next={...old,status:'confirmed',window:{startMs,endMs},bufferMs,paymentStatus:'not_due'};
     delete next.finalFare;
     lock={action:'reserve',id:c.id,startMs,endMs,bufferMs,reopen:true};
    }else if(c.action==='standard_extend_active'){
     const {endMs}=input;
     if(options.ownerCorrection!==true||!this.standardRiders.isManaged(c.id)||old.status!=='active'||(old.payerKind==='venue'&&(input.fareCents!==old.fareCents||this.venueReceivables.approval(c.id)?.approval.fareCents!==old.fareCents))||!whole(endMs)||endMs<=now)return fail('invalid active standard amendment');
     // Retain the existing protected window when the revised itinerary fits.
     const protectedEndMs=Math.max(old.window.endMs,endMs);
     if(input.fareCents!==undefined&&input.fareCents!==old.fareCents){
      if(!noVenueTenderEvidence(sql,c.id)||this.paymentAttempts.get(c.id)||!whole(input.fareCents)||!whole(old.fareCents)||old.reservationRequiredCents>0||old.sharedPaymentVersion||(old.paidCents??0)>0||this.paymentIntents.get(c.id,'balance')||this.paymentIntents.get(c.id,'reservation')||this.hostedBalance.get(c.id)||this.hostedCheckout.get(c.id)||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',c.id).toArray().length)return fail('active fare change requires reconciliation');
     }
     next={...old,window:{...old.window,endMs:protectedEndMs},...(input.fareCents!==undefined?{fareCents:input.fareCents}:{})};
     const slot=sql.exec('SELECT * FROM reservations WHERE id=?',c.id).toArray()[0];
     if(slot?.state!=='active'||slot.end_ms!==old.window.endMs||slot.start_ms!==old.window.startMs)return fail('active reservation requires review');
     if(protectedEndMs>old.window.endMs)lock={action:'extend',id:c.id,endMs:protectedEndMs};
    }else if(c.action==='standard_reschedule'){
     const {startMs,endMs,bufferMs}=input;
     if((old.payerKind==='venue'&&(options.ownerCorrection!==true||!this.standardRiders.isManaged(c.id)||input.fareCents!==old.fareCents||this.venueReceivables.approval(c.id)?.approval.fareCents!==old.fareCents))||old.status!=='confirmed'||![startMs,endMs,bufferMs].every(whole))return fail('invalid standard reschedule');
     if(old.reservationRequiredCents>0||old.sharedPaymentVersion||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',c.id).toArray().length)return fail('reservation change requires review');
     if(input.fareCents!==undefined&&input.fareCents!==old.fareCents&&(!noVenueTenderEvidence(sql,c.id)||this.paymentAttempts.get(c.id)||(old.paidCents??0)>0||!whole(input.fareCents)||!whole(old.fareCents)||this.paymentIntents.get(c.id,'balance')||this.paymentIntents.get(c.id,'reservation')||this.hostedBalance.get(c.id)||this.hostedCheckout.get(c.id)))return fail('fare change requires review');
     next={...old,window:{startMs,endMs},bufferMs,...(input.fareCents!==undefined?{fareCents:input.fareCents}:{})};
     lock={action:'reschedule',id:c.id,startMs,endMs,bufferMs};
    }else{
    const allowed={standard_correct_confirmed:['active','confirmed','correct_active_to_confirmed'],standard_start:['confirmed','active','start'],standard_finish:['active','completed','finish'],standard_cancel:['confirmed','cancelled','cancel'],standard_abort:['active','cancelled','finish'],standard_close:['confirmed','completed','cancel']};
    if(c.action==='standard_correct_confirmed'&&(options.ownerCorrection!==true||!this.standardRiders.isManaged(c.id)||(old.payerKind==='venue'&&(this.venueReceivables.approval(c.id)?.serviceStartMs!==null||!noVenueTenderEvidence(sql,c.id)))))return fail('owner correction required');
    const rule=allowed[c.action];
    if(!rule||old.status!==rule[0])return fail('invalid standard transition');
    if(['standard_start','standard_close'].includes(c.action)&&(old.reservationRequiredCents??0)>(old.reservationPaidCents??0))return fail('required reservation not paid');
    next={...old,status:rule[1]};
    if(['standard_finish','standard_close'].includes(c.action)&&old.fareCents!==undefined){
     const fare=paymentQuote({rideKind:'standard',fareCents:old.fareCents});
     next={...next,finalFare:fare,paymentStatus:old.payerKind==='venue'?'venue_balance_due':fare.totalCents===(old.paidCents??0)?'paid':'awaiting_payment'};
    }
    if(['standard_cancel','standard_abort'].includes(c.action)&&old.fareCents!==undefined){next.paymentStatus='not_due';if(old.sharedPaymentVersion&&old.paidCents>0)next={...next,refundDueCents:old.paidCents,refundStatus:'pending'}}
    lock={action:rule[2],id:c.id};
    }
   }else if(c.action==='request'){
    if(old)return fail('booking exists');
    next=lifecycle.requestExcursion({...input,id:c.id,capacity:4});
    if(input.acknowledged===true)next={...next,termsAcknowledgedMs:now};
   }else{
    if(!old)return fail('booking missing');
    if(c.action==='approve'){
     next=lifecycle.approve(old,{...input,nowMs:now,dispatchClear:true});
     lock={action:'hold',id:c.id,startMs:next.window.startMs,endMs:next.window.endMs,expiresMs:next.holdExpiresMs,bufferMs:input.bufferMinutes*60000};
    }else if(c.action==='renew'){
     if(!this.renewalEligible(old,now)||!whole(input.holdMinutes)||input.holdMinutes<1||input.holdMinutes>180)return fail('renewal requires review');
     const bufferMs=old.window.endMs-old.pickupMs-old.durationMinutes*60000;
     if(!whole(bufferMs))return fail('invalid existing window');
     next={...old,status:'awaiting_payment',holdExpiresMs:Math.min(old.pickupMs,now+input.holdMinutes*60000)};
     lock={action:'hold',id:c.id,startMs:old.window.startMs,endMs:old.window.endMs,expiresMs:next.holdExpiresMs,bufferMs};
    }else if(c.action==='confirm'){
     if(old.sharedPaymentVersion||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',c.id).toArray().length)return fail('shared reservation requires reconciliation');
     next=lifecycle.confirm(old,{nowMs:now,dispatchClear:true,payment:input.payment});
     lock={action:'confirm',id:c.id};
    }else if(c.action==='operational_arrive'){
     const slot=sql.exec('SELECT * FROM reservations WHERE id=?',c.id).toArray()[0];
     if(old.status!=='confirmed'||old.driverPresentMs!==undefined||slot?.state!=='confirmed'||!whole(now)||now<slot.start_ms||now>=slot.end_ms||sql.exec("SELECT id FROM reservations WHERE id<>? AND (state='active' OR (state='buffer' AND end_ms>?)) LIMIT 1",c.id,now).toArray().length)return fail('arrival unavailable');
     next={...old,timingMode:'operational',driverPresentMs:now};
    }else if(c.action==='operational_start'){
     if(old.timingMode!=='operational'||!whole(old.driverPresentMs)||now<old.driverPresentMs||now>=old.window.endMs)return fail('arrival or protected window required');
     next=lifecycle.start(old,{driverPresentMs:old.driverPresentMs,nowMs:now});
     lock={action:'start',id:c.id};
    }else if(c.action==='operational_finish'){
     if(old.timingMode!=='operational')return fail('operational start required');
     next=lifecycle.finish(old,now);lock={action:'finish',id:c.id};
    }else if(c.action==='operational_no_show'){
     if(old.timingMode!=='operational'||!whole(old.driverPresentMs))return fail('arrival required');
     next=lifecycle.cancel(old,{reason:'no_show',nowMs:now,driverPresentMs:old.driverPresentMs});
     lock={action:'cancel',id:c.id};
    }else if(c.action==='start'){
     if(old.timingMode==='operational')return fail('operational timing required');
     next=lifecycle.start(old,{driverPresentMs:input.driverPresentMs,nowMs:now});
     lock={action:'start',id:c.id};
    }else if(c.action==='extend'){
     const extra=input.additionalMinutes;
     if(old.status!=='active'||!whole(extra)||extra===0||extra%15!==0||input.driverApproved!==true)return fail('extension unavailable');
     const durationMinutes=old.durationMinutes+extra;
     const endMs=old.window.endMs+extra*60000;
     if(!whole(durationMinutes)||!whole(endMs)||endMs<=now)return fail('invalid extension');
     next={...old,durationMinutes,window:{...old.window,endMs}};
     lock={action:'extend',id:c.id,endMs};
    }else if(c.action==='finish'){
     if(old.timingMode==='operational')return fail('operational timing required');
     next=lifecycle.finish(old,now);lock={action:'finish',id:c.id};
    }else if(c.action==='settle'){
     if(old.sharedPaymentVersion||this.sql.exec('SELECT attempt_id FROM shared_square_checkouts WHERE booking_id=? LIMIT 1',c.id).toArray().length)return fail('shared payment requires reconciliation');
     next=lifecycle.settle(old,input);
    }else if(c.action==='cancel'){
     if(old.timingMode==='operational'&&input.reason==='no_show')return fail('operational timing required');
     next=lifecycle.cancel(old,{...input,nowMs:now});
     if(old.status==='awaiting_payment'&&old.sharedPaymentVersion&&old.paidCents>0)next={...next,refundDueCents:old.paidCents,refundStatus:'pending'};
     if(old.status==='confirmed'||(old.status==='awaiting_payment'&&now<old.holdExpiresMs))lock={action:'cancel',id:c.id};
    }else if(c.action==='expire'){
     next=lifecycle.expire(old,now);
     if(old.sharedPaymentVersion&&old.paidCents>0)next={...next,refundDueCents:old.paidCents,refundStatus:'pending'};
     // Expired holds are lazily pruned by ReservationLock; no live slot remains.
    }else return fail('unknown action');
   }
  }catch{return fail('invalid lifecycle transition')}
  const reference=c.action==='confirm'?next.reservationReference:c.action==='settle'?next.finalPaymentReference:null;
  if(reference){try{assertCollectiblePaymentReference(sql,reference,provider)}catch{return fail('payment reference already used or requires reconciliation')}}
  if(lock){
   // Only the authenticated owner transition can override a completed standard
   // post-trip buffer. Other reservations, active rides and excursions stay protected.
   const ownerApprovalAvailable=c.action==='standard_reserve'&&options.ownerCanOverrideCompletedStandardBuffer===true;
   const completedStandardBuffers=ownerApprovalAvailable?sql.exec("SELECT r.id FROM reservations r JOIN booking_state b ON b.id=r.id WHERE r.state='buffer' AND r.end_ms>? AND r.start_ms<? AND r.end_ms>? AND json_extract(b.record,'$.kind')='standard' AND json_extract(b.record,'$.status')='completed'",now,lock.endMs,lock.startMs).toArray().map(r=>r.id):[];
   const outcome=super.apply(lock,now,{completedStandardBuffers,bufferOverride:ownerApprovalAvailable&&input.bufferOverride===true,ownerCorrection:options.ownerCorrection===true});if(!outcome.ok)return outcome;
  }
  if(reference)sql.exec('INSERT INTO payment_references VALUES (?,?)',reference,c.id);
  const revision=c.expectedRevision+1, record=JSON.stringify(next);
  sql.exec('INSERT INTO booking_state VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',c.id,revision,record);
  sql.exec('INSERT INTO booking_projection VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record',c.id,revision,record);
  if(old&&next.kind!=='standard'&&['approve','renew','confirm','operational_arrive','operational_start','operational_finish','settle','cancel','expire','operational_no_show'].includes(c.action)){
   this.noticeOwnedExcursion(c.id,revision,now,c.action==='cancel'?'cancel':'update');
   if(c.action==='cancel'&&input.reason==='rider')this.notice('excursion:'+c.id+':rider-cancel','admin_driver_live','driver_cancel',now);
  }
  if(c.action==='cancel'){
   const obligation=this.refundObligation(c.id);
   if(obligation)this.enqueueRefund(c.id,obligation.paymentId);
  }
  const result={ok:true,revision,booking:next};
  sql.exec('INSERT INTO booking_commands VALUES (?,?,?)',c.commandId,payload,JSON.stringify(result));
  return result;
 }
}






