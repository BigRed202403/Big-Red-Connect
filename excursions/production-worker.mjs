import {centralServiceDate,venueWeek,venueEmailHash} from './venue-billing.mjs';
import {excursionView} from './booking-view.mjs';
import {createVenueAccountManager,venueManagerPath,venueManagerEnabled} from './venue-account-manager.mjs';
import {createVenueAccountManagerHost} from './venue-account-manager-host.mjs';
import {createVenueSquareWebhook,venueSquareWebhookPath} from './venue-square-webhook.mjs';
import {autoVenueSendWindow} from './venue-billing.mjs';
import {createVenueOwnerHost,venueOwnerPath,venueOwnerEnabled,venueProviderEnabled,venuePreflightEnabled,privateVenueAccount,runVenueOwnerCommand} from './venue-owner-host.mjs';
import {VenueInvoiceOutbox} from './venue-invoice-outbox.mjs';
import {createProductionVenueInvoiceTransport} from './square-venue-invoices.mjs';
import {normalizeProductionEnv} from './production-config.mjs';
import {readSonaReservationWindow,listSonaReservationWindows} from './sona-reservation-window.mjs';
import {protectedSmsReservation} from './sms-reservation-guard.mjs';
import {createRiderPushStatus,notificationsEnabled} from './booking-notifications.mjs';
import {readFinancialPage} from './financial-reconciliation.mjs';
import {sharedLedgerEnabled} from './shared-payment-production-gate.mjs';
import {SHARED_PAYMENT_PATH,createProductionSharedPaymentHost,runProductionSharedPayment,runOwnedSharedCheckout} from './production-shared-payment.mjs';
import {runProductionMapsSmoke,PRODUCTION_MAPS_SMOKE_OBJECT} from './production-connection-check.mjs';
import {verifyProductionAccessAssertion} from './production-access-assertion.mjs';
import {createProductionStaticPageLoader} from './production-static-page-loader.mjs';
import {migrationEnabled,runProductionMigration,createProductionMigrationHost} from './production-migration-host.mjs';
import {ReviewedRiderIdentityRegistry,createLegacyIdentityReview} from './reviewed-rider-identity.mjs';
import {readPrivateProfileSnapshot} from './private-profile-migration.mjs';
import {standardHostedEnabled,runStandardHostedPayment,createStandardHostedPaymentHost} from './production-standard-hosted-payment.mjs';
import {standardSettlementEnabled,readStandardSettlement,settleStandardReceived,createProductionStandardSettlementHost} from './production-standard-settlement.mjs';
// Production composition only. This file is not deployed by the test workflow.
// The public entrypoint is a strict router; private SQLite namespaces are never
// forwarded directly. All configuration values come from Worker bindings.
import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {createPrivateDispatchReadHost,normalizeDispatchLookup,lookupCanonicalBookings,normalizeVenueStatusQuery,venueBalancePreview,readVenueProviderBatch} from './private-dispatch-read.mjs';
import {createPrivateDispatchWriteHost} from './private-dispatch-write.mjs';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {RiderProfileStore} from './rider-profile-store.mjs';
import {createProductionRiderAuth,productionRiderAuthReady,productionQuoPreflight,PRODUCTION_RIDER_AUTH_OBJECT} from './production-rider-auth.mjs';
import {createProductionProfileStorage} from './production-profile-storage.mjs';
import {createProductionWorkerHost} from './production-worker-host.mjs';
import {createStandardBookingAdapter,standardBookingCoordinatorBinding} from './standard-booking-adapter.mjs';
import {createStandardQuoteResolver} from './standard-ride-pricing.mjs';
import {createPrivateRouteTransport} from './private-routing-service.mjs';
import {createGoogleStandardRouteResolver} from './google-standard-route.mjs';
import {createStandardDriverBookingHost,createVerifiedStandardWindowResolver} from './secure-standard-driver-host.mjs';
import {createOwnedExcursionHost,createOperationalAdminHost} from './operational-app-host.mjs';
import {createGeneralRiderRequestHost,createExcursionDurationHost,dispatchGeneralRiderRequest} from './general-rider-request-host.mjs';
import {createProductionExcursionPricing,createProductionExcursionDuration,reviewedExcursionVenues,resolveProductionPickup} from './production-excursion-pricing.mjs';
import {createOwnerExcursionReviewHost} from './owner-excursion-review-host.mjs';
import {runOwnedHostedPayment,createOwnedHostedPaymentHost} from './production-hosted-payment.mjs';
import {createExcursionCancellationHost} from './excursion-cancellation-host.mjs';
import {runLiveRefundQueue,drainSharedRefundQueue,createOwnerRefundHost} from './production-refunds.mjs';
import {runLiveCheckoutMaintenance} from './production-checkout-maintenance.mjs';
import {createManualStandardBookingHost,createManualStandardBookingService} from './manual-standard-booking.mjs';
import {createManualExcursionHost,createManualExcursionService} from './manual-excursion-booking.mjs';
import {manualExcursionCreationEnabled} from './manual-excursion-gate.mjs';
import {createTrustedManualPosition} from './manual-standard-pricing.mjs';
import {createDriverPageRelease} from './production-driver-page-release.mjs';
import {createSecureStandardEditHost,createSecureStandardEditService} from './secure-standard-edit.mjs';
import {createSecureRiderHost} from './secure-rider-host.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
export {RiderProfileStore};
const production=e=>e?.EXCURSION_ENVIRONMENT==='production';
const standardReady=e=>production(e)&&e.EXCURSION_STANDARD_BOOKINGS_READY==='true'&&e.EXCURSION_SHARED_DISPATCH_READY==='true'&&e.EXCURSION_LEGACY_BOOKINGS_FENCED==='true';
const manualReady=e=>standardReady(e)&&productionRiderAuthReady(e)&&e.EXCURSION_TRANSACTIONAL_PROFILE_READY==='true'&&e.EXCURSION_ADMIN_ENABLED==='true'&&e.EXCURSION_STANDARD_MANUAL_READY==='true';
const paymentReady=e=>standardReady(e)&&e.EXCURSION_OPERATIONAL_TIMING_ENABLED==='true'&&e.EXCURSION_LIVE_PAYMENTS_READY==='true'&&e.EXCURSION_LIVE_PAYMENT_ENABLED==='true';
const ownerReviewReady=e=>paymentReady(e)&&e.EXCURSION_OWNER_REVIEW_READY==='true';
const generalReady=e=>ownerReviewReady(e)&&e.EXCURSION_STANDARD_DRIVER_READY==='true'&&e.EXCURSION_STANDARD_MANUAL_READY==='true'&&e.EXCURSION_STANDARD_FALLBACK_READY==='true'&&e.EXCURSION_STANDARD_SETTLEMENT_ENABLED==='true'&&e.EXCURSION_STANDARD_SETTLEMENT_READY==='true'&&e.EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED==='true'&&e.EXCURSION_LIVE_REFUNDS_ENABLED==='true'&&e.EXCURSION_GENERAL_REQUEST_ENABLED==='true';
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store, private'}});
const fail=()=>Response.json({error:'service unavailable'},{status:503,headers:{'Cache-Control':'no-store, private'}});
const ownerEmail=e=>typeof e?.EXCURSION_OWNER_EMAIL==='string'&&/^[^\s@]+@[^\s@]+$/.test(e.EXCURSION_OWNER_EMAIL)?e.EXCURSION_OWNER_EMAIL.toLowerCase():null;
const ownerManualExcursionReady=e=>manualExcursionCreationEnabled(e)&&generalReady(e)&&manualReady(e);
function ownerMatches(actor,env){return actor?.role==='owner'&&ownerEmail(env)!==null&&actor.id===ownerEmail(env);}
function parseSecret(hex){if(typeof hex!=='string'||!/^[a-fA-F0-9]{64}$/.test(hex))throw Error('Private identity key unavailable');return Uint8Array.from(hex.match(/../g),x=>parseInt(x,16))}
function intConfig(v){if(typeof v!=='string'||!/^\d{1,8}$/.test(v))throw Error('Policy configuration unavailable');return Number(v)}
function parseIds(s){const ids=JSON.parse(s);if(!Array.isArray(ids)||ids.some(x=>typeof x!=='string'||!x))throw Error('Venue configuration unavailable');return ids}
function trustedClientResolver(secret){
 return async req=>{
  const ip=req.headers.get('CF-Connecting-IP');
  if(typeof ip!=='string'||!ip||ip.length>64||!/^[0-9a-fA-F:.]+$/.test(ip))throw Error('Trusted edge client unavailable');
  const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('brc-client-ip-v1:'+ip))),b=>b.toString(16).padStart(2,'0')).join('');
 };
}
export function createProductionOwnerAuthenticator({ctx,env,request}={}){
 return async()=>{
  if(!production(env)||env.EXCURSION_ADMIN_ENABLED!=='true'||!ownerEmail(env)||typeof env.EXCURSION_ACCESS_AUD!=='string'||!env.EXCURSION_ACCESS_AUD)return null;
  try{
   // Static Assets route through an internal router that does not pass ctx.access.
   // In that case authenticate the signed Access assertion rather than trusting headers.
   if(!ctx?.access){
    const ok=await verifyProductionAccessAssertion(request,env);
    return ok?{id:ownerEmail(env),role:'owner'}:null;
   }
   if(ctx.access.aud!==env.EXCURSION_ACCESS_AUD||typeof ctx.access.getIdentity!=='function')return null;
   const i=await ctx.access.getIdentity();
   if(typeof i?.email!=='string'||i.email.toLowerCase()!==ownerEmail(env)||i.service_token_id||i.service_token_name||i.service_token_status===true)return null;
   return {id:ownerEmail(env),role:'owner'};
  }catch{return null}
 };
}
export class ProductionBookingCoordinator extends DurableObject{
 constructor(ctx,env){super(ctx,env);env=normalizeProductionEnv(env);this.bindings=env;this.impl=new BookingCoordinator(ctx,env,async id=>{const p=JSON.parse(await createProductionProfileStorage(env.RIDER_PROFILE_PRIVATE).get("profile:"+id));if(p?.riderId!==id||typeof p.notifyPref!=="string")throw Error("Push preference unavailable");return ["push","both"].includes(p.notifyPref)});this.pushStatus=createRiderPushStatus({loadProfile:async id=>JSON.parse(await createProductionProfileStorage(env.RIDER_PROFILE_PRIVATE).get("profile:"+id)),lookup:async id=>notificationsEnabled(env)?await env.PRIVATE_BOOKING_PUSH.checkRider(id):'unknown'})}
 listSonaReservationWindows(){if(!standardReady(this.bindings))throw Error('Reservation lookup disabled');return listSonaReservationWindows(this.impl.sql)}
 protectedSmsReservation(phone,riderId){if(!standardReady(this.bindings))return null;return protectedSmsReservation(this.impl.sql,phone,riderId)}

 readSonaReservationWindow(id){if(!standardReady(this.bindings))return null;return readSonaReservationWindow(this.impl.sql,id)}
 readStandardSettlement(actor,id){if(!standardSettlementEnabled(this.bindings)||!ownerMatches(actor,this.bindings))return null;return readStandardSettlement(this.impl,actor,id)}
 async settleStandardReceived(actor,command){if(!standardSettlementEnabled(this.bindings)||!ownerMatches(actor,this.bindings))return {status:"conflict"};await this.impl.scheduleNotices();return settleStandardReceived(this.impl,actor,command)}
 readFinancePage(actor,query){if(!paymentReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Finance unavailable');return readFinancialPage(this.impl.sql,{...query,shared:sharedLedgerEnabled(this.bindings)})}
 async runSharedPayment(actor,b){return runProductionSharedPayment({env:this.bindings,coordinator:this.impl,actor,b})}
 async runStandardHostedPayment(actor,command){if(!standardHostedEnabled(this.bindings)||!(actor?.role==='rider'||ownerMatches(actor,this.bindings)))return {status:'unavailable'};await this.impl.scheduleNotices();const shared=await runOwnedSharedCheckout({env:this.bindings,coordinator:this.impl,actor,bookingId:command?.bookingId,action:command?.action,kind:'standard'});if(shared)return shared;return runStandardHostedPayment({env:this.bindings,coordinator:this.impl,actor,bookingId:command?.bookingId,action:command?.action})}
 withoutPickupEstimate(command){const {pickupTravelMinutes,...canonical}=command;return canonical}
 async savePickupEstimate(command){const n=command?.pickupTravelMinutes;if(!Number.isSafeInteger(n)||n<0||n>180)return;try{const key='pickup-travel:'+command.id;if(!await this.impl.storage.get(key))await this.impl.storage.put(key,{minutes:n})}catch{/* Advisory only; do not interrupt an accepted booking. */}}
 async estimatePickupTravel(actor,id){
  if(!ownerReviewReady(this.bindings)||!ownerMatches(actor,this.bindings)||typeof id!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(id))return {minutes:null};
  const view=this.impl.readOperationalBoard(actor)?.bookings.find(v=>v.id===id&&v.status==='requested');if(!view)return {minutes:null};
  const key='pickup-travel:'+id;
  // One server-side claim per booking prevents repeated paid routing calls across devices.
  const claimed=await this.impl.storage.transaction(async txn=>{const prior=await txn.get(key);if(prior&&(Number.isSafeInteger(prior.minutes)||prior.version===2))return {prior};await txn.put(key,{version:2,pending:true});return {created:true}});
  if(claimed.prior)return {minutes:Number.isSafeInteger(claimed.prior.minutes)?claimed.prior.minutes:null,pending:claimed.prior.pending===true};
  try{const estimate=await resolveProductionPickup({pickupAddress:view.itinerary.pickup,actor,hq:{lat:35.31810,lng:-97.49453},routeTransport:createPrivateRouteTransport(this.bindings.PRIVATE_ROUTING),reserveBudget:({owner,calls})=>owner==='rider-admin-manual'?this.impl.standardRouteBudget.reserveManualOwner(calls):false});const minutes=estimate.pickupTravelMinutes??null;await this.impl.storage.put(key,{version:2,minutes});return {minutes}}catch{await this.impl.storage.put(key,{version:2,minutes:null});return {minutes:null}}
 }
 #check(){if(!standardReady(this.bindings))throw Error('Standard bookings unavailable')}
 // The clock is read within the production object, not from HTTP bodies.
 async editDriverStandard(actor,command){if(!manualReady(this.bindings)||this.bindings.EXCURSION_STANDARD_FALLBACK_READY!=='true'||!ownerMatches(actor,this.bindings))throw Error('Secure edit unavailable');let verifiedContactOwner=null;const before=this.impl.readDriverStandard(actor,command.id)?.booking,phone=command.changes?.rider?.phone;
  if(before?.rider?.riderId&&phone!==undefined&&phone!==before.rider.phone){const verified=await this.bindings.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).resolveManualRider(actor,phone);if(verified?.riderId!==before.rider.riderId)return {status:'identity_review_required'};verifiedContactOwner=verified.riderId;}
  await this.impl.scheduleProjection();const result=this.impl.editDriverStandard(actor,command,Date.now(),verifiedContactOwner);if(result.status==='updated'){try{await this.impl.flushProjection()}catch{}}return result}
 recoverManualExcursion(actor,bookingId){if(!ownerManualExcursionReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Manual excursion unavailable');return this.impl.recoverManualExcursion(actor,bookingId)}
 findManualExcursion(actor,bookingId,requestHash){if(!ownerManualExcursionReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Manual excursion unavailable');return this.impl.findManualExcursion(actor,bookingId,requestHash)}
 async createManualExcursion(actor,riderId,requestHash,command,consent){if(!ownerManualExcursionReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Manual excursion unavailable');await this.impl.scheduleProjection();const result=this.impl.createManualExcursion(actor,riderId,requestHash,this.withoutPickupEstimate(command),consent);if(result.status==='requested'){await this.savePickupEstimate(command);try{await this.impl.flushProjection()}catch{}}return result}
 findManualStandard(actor,bookingId,draftHash){if(!manualReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Manual dispatch unavailable');return this.impl.findManualStandard(actor,bookingId,draftHash)}
 findHistoricalVenue(actor,bookingId,draftHash,sourceReference){if(!manualReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Historical import unavailable');return this.impl.standardRiders.findHistoricalVenue(actor,bookingId,draftHash,sourceReference)}
 async importHistoricalVenue(actor,command){
  if(!manualReady(this.bindings)||!ownerMatches(actor,this.bindings)||!venueProviderEnabled(this.bindings))return {status:'conflict'};
  return this.#withVenueLock(async()=>{
   const s=command?.sponsor;
   if(!s||typeof command.sourceReference!=='string'||!/^AC[A-Za-z0-9_-]{1,126}$/.test(command.sourceReference)||Object.hasOwn(s,'inquiryId'))return {status:'conflict'};
   const manager=await this.#manager(),requester=await manager.manualRequester(actor,s.accountId,s.manualRequesterPhone),managed=await manager.sponsorship(s.accountId,s.reviewedFareCents,s.aboveThresholdApproved===true);
   if(!requester||!managed||requester.activatedAt!==managed.activatedAt||command.serviceDate!==centralServiceDate(Date.now()))return {status:'conflict'};
   const {manualRequesterPhone,...approval}=s;
   await this.impl.scheduleNotices();await this.impl.scheduleProjection();
   const result=this.impl.standardRiders.importHistoricalVenue(actor,{...command,sponsor:{...approval,inquiryId:command.sourceReference}},Date.now(),managed);
   if(result?.status==='completed')try{await this.impl.flushProjection()}catch{}
   return result;
  });
 }
 createManualStandard(actor,owner,draftHash,booking){if(!manualReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Manual dispatch unavailable');return this.impl.createManualStandard(actor,owner,draftHash,booking)}
 findStandardRequest(...args){this.#check();return this.impl.findStandardRequest(...args)}
 beginStandardQuote(owner,key){this.#check();return this.impl.beginStandardQuote(owner,key)}
 completeStandardQuote(owner,key,token,quote){this.#check();return this.impl.completeStandardQuote(owner,key,token,quote)}
 reserveStandardRouteBudget(owner,calls){this.#check();return this.impl.reserveStandardRouteBudget(owner,calls)}
 // This private RPC is separate from the ordinary rider budget; actor is
 // server-derived by the authenticated owner hosts, never supplied in a draft.
 reserveOwnerManualRouteBudget(actor,calls){if(!manualReady(this.bindings)||!ownerMatches(actor,this.bindings))return false;return this.impl.standardRouteBudget.reserveManualOwner(calls)}

 async createOwnedStandard(...args){this.#check();await this.impl.scheduleNotices();return this.impl.createOwnedStandard(...args)}
 readOwnedStandard(...args){this.#check();return this.impl.readOwnedStandard(...args)}
 listOwnedStandard(...args){this.#check();return this.impl.listOwnedStandard(...args)}
 async cancelOwnedStandard(owner,id){this.#check();await this.impl.scheduleNotices();return this.impl.cancelOwnedStandard(owner,id)}
 async lookupPrivateDispatch(actor,query){
  if(!standardReady(this.bindings)||!ownerMatches(actor,this.bindings)||this.bindings.EXCURSION_PRIVATE_DISPATCH_READ_ENABLED!=='true')return null;
  const q=normalizeDispatchLookup(query);if(!q)return null;
  let linked=null;
  if(q.phone){try{const r=await this.bindings.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).resolveManualRider(actor,q.phone);if(r?.phone===q.phone&&typeof r.riderId==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(r.riderId))linked=r.riderId}catch{/* Standard exact phone search remains available without identity resolution. */}}
  return lookupCanonicalBookings(this.impl.sql,query,linked);
 }
 async readPrivateVenueStatus(actor,query){
  if(!standardReady(this.bindings)||!ownerMatches(actor,this.bindings)||this.bindings.EXCURSION_PRIVATE_DISPATCH_READ_ENABLED!=='true'||!venueManagerEnabled(this.bindings))return null;
  const q=normalizeVenueStatusQuery(query);if(!q)return null;
  const list=await (await this.#manager()).command(actor,{action:'list'});if(list?.status!=='ok'||!Array.isArray(list.accounts))return null;
  const period=q.periodStart??venueWeek(centralServiceDate(Date.now())).start;
  const matched=list.accounts.filter(a=>typeof a.id==='string'&&typeof a.name==='string'&&(a.id.toLowerCase()===q.query||a.name.toLowerCase().includes(q.query)));
  const accounts=matched.map(a=>({accountId:a.id,name:a.name,status:a.status,requestersConfirmed:a.requestersConfirmed===true,termsConfirmed:a.termsConfirmed===true,representatives:Array.isArray(a.representatives)?a.representatives.map(r=>({name:r.name,phone:r.phone})):[],billingEmail:a.billingEmail??null,fareApprovalThresholdCents:a.fareApprovalThresholdCents??null,customerConfigured:!!a.customerId,globalVenueBillingEnabled:venueProviderEnabled(this.bindings),balance:venueBalancePreview(this.impl.sql,a,period)}));
  if(q.provider==='verify'){
   const a=matched.length===1?matched[0]:null;
   if(!a||!(a.id.toLowerCase()===q.query||a.name.toLowerCase()===q.query))return {status:'ok',accounts,providerEvidence:{status:'select_exact_venue'}};
   if(a.status!=='active'||!a.customerId||a.termsConfirmed!==true||!venueProviderEnabled(this.bindings))return {status:'ok',accounts,providerEvidence:{status:'unavailable'}};
   try{const emailHash=await venueEmailHash(a.billingEmail);const provider=createProductionVenueInvoiceTransport(this.bindings);
    const batch=readVenueProviderBatch(this.impl.sql,a,period);const providerEvidence=await provider.inspectVenueWeek({owner:actor,accountId:a.id,periodStart:period,customerId:a.customerId,batch,...(emailHash?{recipientEmailHash:emailHash}:{})});
    if(!batch&&accounts[0].balance.totals.some(x=>x.totalCents>0)){providerEvidence.status='review_required';providerEvidence.issues.push('canonical_balance_without_provider_batch')}
    return {status:'ok',accounts,providerEvidence};
   }catch{return {status:'ok',accounts,providerEvidence:{status:'review_required',issues:['provider_read_unavailable']}}}
  }
  return {status:'ok',accounts};
 }
 readPrivateDispatchSlots(actor){this.#check();if(!ownerMatches(actor,this.bindings))return null;return this.impl.readPrivateDispatchSlots(actor)}
 readPrivateExcursion(actor,id){if(!ownerReviewReady(this.bindings)||!ownerMatches(actor,this.bindings))return null;const row=this.impl.readOwnerExcursionAmendment(actor,id);return row?{...excursionView(row.booking,row.revision,Date.now()),...this.impl.readOwnerExcursionContact(actor,id)}:null}
 readDriverStandard(actor,id){this.#check();if(!ownerMatches(actor,this.bindings))return null;return this.impl.readDriverStandard(actor,id)}
 async listDriverStandard(actor,includePushStatus=false){this.#check();if(!ownerMatches(actor,this.bindings))return null;const rows=this.impl.listDriverStandard(actor);if(!includePushStatus)return rows;const active=rows.filter(r=>!['COMPLETED','CANCELLED','DECLINED'].includes(r.booking.status));const statuses=await this.pushStatus(active.map(r=>r.booking.rider?.riderId??null));return rows.map(r=>active.includes(r)?{...r,booking:{...r.booking,pushStatus:statuses.get(r.booking.rider?.riderId??null)??'unknown'}}:{...r,booking:{...r.booking,historyPaymentReview:this.impl.standardHistoryNeedsReview(r.booking.id)}})}
 // One coordinator owns registry mutations and sponsored acceptance. Ordinary
 // dispatch never waits for venue administration or provider verification.
 #withVenueLock(fn){const prior=this.venueLock??Promise.resolve();const next=prior.catch(()=>{}).then(fn);this.venueLock=next.catch(()=>{});return next}
 #manager(){
  if(!this.venueManager)this.venueManager=createVenueAccountManager({storage:this.impl.storage,keySecret:parseSecret(this.bindings.EXCURSION_PHONE_KEY_HEX),env:this.bindings,verifyPermissions:(customerId,options)=>createProductionVenueInvoiceTransport(this.bindings).verifyPermissions(customerId,options)});
  return this.venueManager;
 }
 async venueAccountManager(actor,cmd){
  if(!standardReady(this.bindings)||!ownerMatches(actor,this.bindings)||!venueManagerEnabled(this.bindings))return {status:'unavailable'};
  return this.#withVenueLock(async()=>{try{return await (await this.#manager()).command(actor,cmd)}catch{return {status:'review_required'}}});
 }
 async classifyManagedVenue(event){
  if(!standardReady(this.bindings)||this.bindings.BRC_VENUE_INTAKE_ENABLED!=='true')return {kind:'ordinary'};
  return (await this.#manager()).classify(event);
 }
 async #venueBillingEnv(){return (await this.#manager()).billingEnv()}
 #venueOutbox(){
  if(!this.venueOutbox){const provider=createProductionVenueInvoiceTransport(this.bindings);this.venueProvider=provider;this.venueOutbox=new VenueInvoiceOutbox({storage:this.impl.storage,receivables:this.impl.venueReceivables,provider});}
  return this.venueOutbox;
 }
 async venueSquareEvent(event){
  const e=this.bindings;if(!standardReady(e)||!venueProviderEnabled(e)||!e.EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY)return {status:'unavailable'};
  const actor={id:ownerEmail(e),role:'owner'};if(!actor.id)return {status:'unavailable'};
  const outbox=this.#venueOutbox(),billingEnv=await this.#venueBillingEnv();
  return outbox.handleEvent({actor,event,accountFor:id=>privateVenueAccount(billingEnv,id),merchantFor:async customerId=>(await this.venueProvider.verifyAccount(customerId)).merchantId});
 }
 reviewedVenueInquiries(actor,inquiries){
  if(!ownerMatches(actor,this.bindings)||!venueOwnerEnabled(this.bindings)||!Array.isArray(inquiries)||inquiries.length>100)return [];
  return inquiries.map(i=>({...i,state:this.impl.sql.exec('SELECT booking_id FROM venue_inquiry_links WHERE inquiry_id=?',i.provider_message_id).toArray().length?'REVIEWED':i.state}));
 }
 async runVenueCommand(actor,command){
  if(!standardReady(this.bindings)||!ownerMatches(actor,this.bindings)||(!venueOwnerEnabled(this.bindings)&&!venuePreflightEnabled(this.bindings)))return {status:'unavailable'};
  if(venuePreflightEnabled(this.bindings))return runVenueOwnerCommand({env:this.bindings,actor,command,provider:createProductionVenueInvoiceTransport(this.bindings)});
  return runVenueOwnerCommand({env:await this.#venueBillingEnv(),actor,command,outbox:this.#venueOutbox(),provider:this.venueProvider});
 }
 async transitionDriverStandard(actor,command){
  this.#check();if(!ownerMatches(actor,this.bindings))return {status:'conflict'};
  if(command?.sponsor)return this.#withVenueLock(async()=>{
   const e=this.bindings,s=command.sponsor;
   if(!venueProviderEnabled(e))return {status:'conflict'};
   if(Object.hasOwn(s,'manualRequesterPhone')){
    if(Object.hasOwn(s,'inquiryId'))return {status:'conflict'};
    const manager=await this.#manager();
    const requester=await manager.manualRequester(actor,s.accountId,s.manualRequesterPhone);
    const managed=await manager.sponsorship(s.accountId,s.reviewedFareCents,s.aboveThresholdApproved===true);
    if(!requester||!managed||requester.activatedAt!==managed.activatedAt)return {status:'conflict'};
    const {manualRequesterPhone,...approval}=s;
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([command.id,s.accountId,requester.revision,manualRequesterPhone])));
    const inquiryId='MANUAL-'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    await this.impl.scheduleNotices();
    return this.impl.transitionDriverStandard(actor,{...command,sponsor:{...approval,inquiryId}},Date.now(),managed);
   }
   if(!/^AC[A-Za-z0-9_-]{1,126}$/.test(s.inquiryId??''))return {status:'conflict'};
   const managed=await (await this.#manager()).sponsorship(s.accountId,s.reviewedFareCents,s.aboveThresholdApproved===true);
   if(managed===null||managed===undefined&&!privateVenueAccount(e,s.accountId)?.terms)return {status:'conflict'};
   const inquiry=await e.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).readVenueInquiry(actor,s.inquiryId);
   if(inquiry?.venue_id!==s.accountId||managed&&(!Number.isSafeInteger(inquiry.event_at)||inquiry.event_at<managed.activatedAt))return {status:'conflict'};
   const link=this.impl.sql.exec('SELECT booking_id FROM venue_inquiry_links WHERE inquiry_id=?',s.inquiryId).toArray()[0];
   if(link&&link.booking_id!==command.id)return {status:'conflict'};
   await this.impl.scheduleNotices();return this.impl.transitionDriverStandard(actor,command,Date.now(),managed);
  });
  await this.impl.scheduleNotices();return this.impl.transitionDriverStandard(actor,command)
 }
 importLegacyStandardSnapshot(actor,plan){
  const e=this.bindings;
  if(!migrationEnabled(e)||e.EXCURSION_MIGRATION_EXECUTE_ENABLED!=='true'||e.EXCURSION_LEGACY_BOOKINGS_FENCED!=='true'||e.EXCURSION_LEGACY_PROFILE_FENCED!=='true'||!ownerMatches(actor,e)||plan?.sourceDigest!==e.EXCURSION_MIGRATION_BOOKING_DIGEST)throw Error('Legacy migration unavailable');
  return this.impl.importLegacyStandardSnapshot(plan)
 }
 async executeGeneralRiderRequest(command,actor){if(!generalReady(this.bindings))throw Error('Excursion request unavailable');await this.impl.scheduleNotices();const result=this.impl.executeGeneralRiderRequest(this.withoutPickupEstimate(command),actor);if(result.ok)await this.savePickupEstimate(command);return result}
 async executeOwnerExcursionReview(actor,command){
  if(!ownerReviewReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Owner review unavailable');
  if(command?.action==='amend'){
   const row=this.impl.readOwnerExcursionAmendment(actor,command.id);
   let pricing=null;
   const old=row?.booking,patch=command.patch;
   if(row?.revision===command.expectedRevision&&old&&patch&&!['active','completed','cancelled','expired','awaiting_balance'].includes(old.status)&&(patch.pickupMs!==undefined&&patch.pickupMs!==old.pickupMs||patch.durationMinutes!==undefined&&patch.durationMinutes!==old.durationMinutes||patch.pickup!==undefined&&patch.pickup!==old.itinerary.pickup)){
    const env=this.bindings,resolvePricing=createProductionExcursionPricing({venues:reviewedExcursionVenues(env.EXCURSION_REVIEWED_VENUES),routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),hq:{lat:35.31810,lng:-97.49453},reserveBudget:({owner,calls})=>owner==='rider-admin-manual'?this.impl.standardRouteBudget.reserveManualOwner(calls):false});
    const result=await resolvePricing({draft:{pickupMs:patch.pickupMs??old.pickupMs,durationMinutes:patch.durationMinutes??old.durationMinutes,passengers:patch.passengers??old.passengers,itinerary:{...old.itinerary,pickup:patch.pickup??old.itinerary.pickup,venueId:old.itinerary.venueId??'custom'}},actor,env,now:Date.now()});
    pricing={...result,minimumMinutes:result.highDemand?120:60};
   }
   await this.impl.scheduleNotices();await this.impl.scheduleProjection();
   let verifiedContactOwner=null;if(patch?.contactPhone!==undefined){const v=await this.bindings.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).resolveManualRider(actor,patch.contactPhone);if(!v?.riderId)return {ok:false,error:'reviewed contact required'};verifiedContactOwner=v.riderId;}
   const result=this.impl.executeOwnerExcursionAmend(command,actor,pricing,Date.now(),verifiedContactOwner);
   if(result.ok)await this.impl.flushProjection();
   return result;
  }
  await this.impl.scheduleNotices();return this.impl.executeOwnerExcursionReview(command,actor,{holdMinutes:intConfig(this.bindings.EXCURSION_HOLD_MINUTES),bufferMinutes:intConfig(this.bindings.EXCURSION_STANDARD_BUFFER_MINUTES)})
 }
 async runOwnedHostedPayment(actor,command){
  if(!paymentReady(this.bindings))return {status:'unavailable'};
  await this.impl.scheduleNotices();
  const shared=await runOwnedSharedCheckout({env:this.bindings,coordinator:this.impl,actor,bookingId:command?.bookingId,purpose:command?.purpose,action:command?.action,kind:'excursion'});if(shared)return shared;
  return runOwnedHostedPayment({env:this.bindings,coordinator:this.impl,actor,bookingId:command?.bookingId,purpose:command?.purpose,action:command?.action})
 }
 async executeExcursionCancellation(actor,command){
  this.#ops();
  if(!paymentReady(this.bindings)||!(actor?.role==='rider'||ownerMatches(actor,this.bindings)))return {ok:false};
  await this.impl.scheduleNotices();return this.impl.executeExcursionCancellation(command,actor)
 }
 async runRefundMaintenance(actor){
  if(!paymentReady(this.bindings)||!ownerMatches(actor,this.bindings)||this.bindings.EXCURSION_LIVE_REFUNDS_ENABLED!=='true')throw Error('Refund maintenance unavailable');
  await this.impl.scheduleNotices();
  const closure=await runLiveCheckoutMaintenance({env:this.bindings,coordinator:this.impl,actor});
  const refunds=await runLiveRefundQueue({env:this.bindings,coordinator:this.impl,actor});
  const shared=await drainSharedRefundQueue({env:this.bindings,coordinator:this.impl,actor});
  return {completed:refunds.completed+shared.completed,pending:refunds.pending+shared.pending,review:refunds.review+shared.review+closure.review}
 }
 #ops(){if(!production(this.bindings)||this.bindings.EXCURSION_SHARED_DISPATCH_READY!=='true'||this.bindings.EXCURSION_OPERATIONAL_TIMING_ENABLED!=='true')throw Error('Excursion operations unavailable')}
 readOwnedExcursions(actor){this.#ops();return this.impl.readOwnedExcursions(actor)}
 async readOperationalBoard(actor,includePushStatus=false){this.#ops();if(!ownerMatches(actor,this.bindings))return null;const board=this.impl.readOperationalBoard(actor);if(!includePushStatus||!board)return board;const ids=board.bookings.map(v=>this.impl.sql.exec('SELECT rider_id FROM booking_rider_owners WHERE booking_id=?',v.id).toArray()[0]?.rider_id??null);const statuses=await this.pushStatus(ids);return {...board,bookings:board.bookings.map((v,i)=>({...v,pushStatus:statuses.get(ids[i])??'unknown'}))}}
 async executeOperationalTiming(command,actor){this.#ops();if(!ownerMatches(actor,this.bindings))return {ok:false};await this.impl.scheduleNotices();return this.impl.executeOperationalTiming(command,actor)}
 // Private namespace HTTP calls are restricted even within the project.
 fetch(req){if(production(this.bindings)&&this.bindings.EXCURSION_RIDER_ENABLED==='true'&&new URL(req.url).pathname==='/owned-rider-payment'&&req.method==='POST')return this.impl.fetch(req);return hidden()}
 async alarm(){
  await this.impl.alarm();
  const e=this.bindings;if(!standardReady(e)||!venueProviderEnabled(e))return;
  const now=Date.now(),actor={id:ownerEmail(e),role:'owner'};if(!actor.id)return;
  const storage=this.impl.storage,last=await storage.get('venue-billing-last-tick');
  if(Number.isSafeInteger(last)&&now-last<300000)return;
  await storage.put('venue-billing-last-tick',now);
  try{
   const billingEnv=await this.#venueBillingEnv();
   const rows=this.#venueOutbox().list(actor).filter(x=>x&&(['unbilled','sync_pending','order_open','draft_pending','outstanding','partial','paid','review'].includes(x.state)||['draft','publish_pending'].includes(x.state)&&privateVenueAccount(billingEnv,x.accountId)?.autoEmailRecipientHash&&autoVenueSendWindow(x.periodStart,now))&&privateVenueAccount(billingEnv,x.accountId)?.terms);
   if(!rows.length)return;
   const index=(await storage.get('venue-billing-tick-index')??0)%rows.length,row=rows[index];
   await storage.put('venue-billing-tick-index',(index+1)%rows.length);
   const auto=privateVenueAccount(billingEnv,row.accountId)?.autoEmailRecipientHash&&autoVenueSendWindow(row.periodStart,now)&&['unbilled','sync_pending','order_open','draft_pending','draft','publish_pending'].includes(row.state);
   const command={accountId:row.accountId,periodStart:row.periodStart,action:auto?'auto':row.invoiceId?'reconcile':'sync'};
   if(auto)await this.#withVenueLock(()=>this.runVenueCommand(actor,command));else await this.runVenueCommand(actor,command);
  }catch{/* Remains journaled for owner review, never publishes or charges. */}
 }
}
export class ProductionRiderAuth extends DurableObject{
 constructor(ctx,env){super(ctx,env);env=normalizeProductionEnv(env);this.ctxRef=ctx;this.bindings=env}
 async precutoverIdentityReview(actor,input){
  const env=this.bindings;
  if(!ownerMatches(actor,env)||env.EXCURSION_ADMIN_ENABLED!=='true'||!migrationEnabled(env)||productionRiderAuthReady(env))return {status:'unavailable'};
  const operation=input?.action;
  if(operation==='identity_apply'){
   if(env.EXCURSION_MIGRATION_EXECUTE_ENABLED!=='true'||env.EXCURSION_LEGACY_PROFILE_FENCED!=='true'||env.EXCURSION_LEGACY_BOOKINGS_FENCED!=='true'||input.profileDigest!==env.EXCURSION_MIGRATION_PROFILE_DIGEST)return {status:'unavailable'};
  }else if(env.EXCURSION_MIGRATION_EXECUTE_ENABLED==='true'||!['identity_list','identity_attest'].includes(operation))return {status:'unavailable'};
  const service=await createLegacyIdentityReview({registry:new ReviewedRiderIdentityRegistry(this.ctxRef),phoneKeySecret:parseSecret(env.EXCURSION_PHONE_KEY_HEX),
   readSnapshot:()=>readPrivateProfileSnapshot(env.LEGACY_PROFILE_SOURCE,{bulk:true}),
   loadMigratedProfile:async id=>JSON.parse(await createProductionProfileStorage(env.RIDER_PROFILE_PRIVATE).get('profile:'+id))});
  if(operation==='identity_list')return service.list();
  if(operation==='identity_attest')return service.stage(input);
  return {status:'identity_applied',...await service.apply(input.profileDigest)};
 }
 readVenueInquiry(actor,id){
  if(!ownerMatches(actor,this.bindings)||!venueOwnerEnabled(this.bindings)||!/^AC[A-Za-z0-9_-]{1,126}$/.test(id))return null;
  const sql=this.ctxRef.storage.sql;
  if(!sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='venue_inquiry_refs'").toArray().length)return null;
  return sql.exec('SELECT provider_message_id,venue_id,event_at,state FROM venue_inquiry_refs WHERE provider_message_id=?',id).toArray()[0]??null;
 }
 listVenueInquiries(actor){
  if(!ownerMatches(actor,this.bindings)||!venueOwnerEnabled(this.bindings))return [];
  const sql=this.ctxRef.storage.sql;
  if(!sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='venue_inquiry_refs'").toArray().length)return [];
  return sql.exec('SELECT provider_message_id,venue_id,event_at,state FROM venue_inquiry_refs ORDER BY event_at DESC LIMIT 100').toArray();
 }
 async runMapsSmoke(actor){if(!ownerMatches(actor,this.bindings))return {status:'unavailable'};return runProductionMapsSmoke(this.bindings,this.ctxRef.storage)}
 async #compose(owner=null){
  const env=this.bindings;
  if(!productionRiderAuthReady(env)||env.EXCURSION_TRANSACTIONAL_PROFILE_READY!=='true')throw Error('Production rider auth unavailable');
  const secret=parseSecret(env.EXCURSION_PHONE_KEY_HEX),profileStore=createProductionProfileStorage(env.RIDER_PROFILE_PRIVATE);
  let standardBookingAdapter;
  if(standardReady(env)){
   const coordinator=standardBookingCoordinatorBinding(env);
   const resolveRoute=createGoogleStandardRouteResolver({routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),hq:{lat:35.31810,lng:-97.49453},eventPlaceIds:parseIds(env.EXCURSION_EVENT_PLACE_IDS),airportPlaceIds:parseIds(env.EXCURSION_AIRPORT_PLACE_IDS||'[]'),reserveBudget:({owner,calls})=>coordinator.reserveStandardRouteBudget(owner,calls)});
   standardBookingAdapter=createStandardBookingAdapter({coordinator,profileStore,resolveQuote:createStandardQuoteResolver({resolveRoute})});
  }
  return createProductionRiderAuth({ctx:this.ctxRef,env,phoneKeySecret:secret,profileStore,
   loadExistingProfile:async id=>JSON.parse(await profileStore.get('profile:'+id)),
   authenticateOwner:async()=>ownerMatches(owner,env)?owner:null,
   resolveClientKey:trustedClientResolver(secret),standardBookingAdapter});
 }
 async fetch(req){try{
  const auth=await this.#compose(),env=this.bindings,u=new URL(req.url),sessions={authenticate:r=>auth.authenticate(r)},origin=env.EXCURSION_RIDER_ORIGIN;
  const general=generalReady(env);
  const venues=general?reviewedExcursionVenues(env.EXCURSION_REVIEWED_VENUES):undefined;
  if(u.pathname==='/secure-rider/excursions')return createOwnedExcursionHost({origin,sessions,requestAvailable:general,paymentAvailable:paymentReady(env),cancellationAvailable:paymentReady(env),venues})(req,env);
  if(u.pathname==='/secure-rider/excursions/duration'){
   if(!general)return hidden();
   const coordinator=standardBookingCoordinatorBinding(env);
   const resolveDuration=createProductionExcursionDuration({routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),reserveBudget:({owner,calls})=>coordinator.reserveStandardRouteBudget(owner,calls)});
   return createExcursionDurationHost({origin,sessions,resolveDuration})(req,env);
  }
  if(['/secure-rider/excursions/quote','/secure-rider/excursions/request'].includes(u.pathname)){
   if(!general)return hidden();
   const coordinator=standardBookingCoordinatorBinding(env);
   const resolvePricing=createProductionExcursionPricing({venues,routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),hq:{lat:35.31810,lng:-97.49453},reserveBudget:({owner,calls})=>coordinator.reserveStandardRouteBudget(owner,calls)});
   return createGeneralRiderRequestHost({origin,sessions,resolvePricing,dispatch:dispatchGeneralRiderRequest})(req,env);
  }
  if(u.pathname==='/secure-rider/excursions/payment'){
   if(!paymentReady(env))return hidden();
   return createOwnedHostedPaymentHost({origin,sessions,dispatch:(actor,command)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).runOwnedHostedPayment(actor,command)})(req,env);
  }
  if(u.pathname==='/secure-rider/excursions/cancel')return createExcursionCancellationHost({origin,role:'rider',authenticate:r=>sessions.authenticate(r),isReady:paymentReady,dispatch:(actor,command)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).executeExcursionCancellation(actor,command)})(req,env);
  if(u.pathname==='/secure-rider/standard-payment/checkout')return createStandardHostedPaymentHost({origin,role:'rider',authenticate:r=>sessions.authenticate(r),dispatch:(actor,command)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).runStandardHostedPayment(actor,command)})(req,env);
  if(u.pathname==='/secure-rider/payment')return createSecureRiderHost({origin,sessions})(req,env);
  return await auth.fetch(req);
 }catch{return fail()}}
 async resolveManualRider(actor,phone){if(!manualReady(this.bindings)||!ownerMatches(actor,this.bindings))throw Error('Owner review unavailable');return (await this.#compose(actor)).resolveReviewedPhone(phone)}
 async approveExisting(actor,input){
  if(!ownerMatches(actor,this.bindings)||this.bindings.EXCURSION_ADMIN_ENABLED!=='true')throw Error('Owner authorization required');
  const origin=this.bindings.EXCURSION_IDENTITY_ADMIN_ORIGIN;
  const internal=new Request(origin+'/secure-admin/rider-identity-review',{method:'POST',headers:{Origin:origin}});
  return (await this.#compose(actor)).approveExisting(internal,input);
 }
}
async function readReview(req){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const reader=req.body.getReader(),decode=new TextDecoder('utf-8',{fatal:true});let raw='',n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>1024){await reader.cancel();throw Error()}raw+=decode.decode(value,{stream:true})}raw+=decode.decode()}finally{reader.releaseLock()}
 const b=JSON.parse(raw);
 if(!b||Object.keys(b).length!==3||typeof b.riderId!=='string'||typeof b.verifiedContactPhone!=='string'||b.contactVerified!==true)throw Error();
 return b;
}
// Accessible only through an explicitly configured named Worker service binding.
export class PrivateDispatchReads extends WorkerEntrypoint {
 async fetch(req){
  const env=normalizeProductionEnv(this.env);
  if(!standardReady(env)||env.EXCURSION_PRIVATE_DISPATCH_READ_ENABLED!=='true'||!ownerEmail(env))return hidden();
  const coordinator=standardBookingCoordinatorBinding(env),actor={id:ownerEmail(env),role:'owner'};
  return createPrivateDispatchReadHost({list:()=>coordinator.listDriverStandard(actor),read:id=>coordinator.readDriverStandard(actor,id),readExcursion:id=>coordinator.readPrivateExcursion(actor,id),slots:()=>coordinator.readPrivateDispatchSlots(actor),excursions:()=>coordinator.readOperationalBoard(actor),lookup:q=>coordinator.lookupPrivateDispatch(actor,q),venueStatus:q=>coordinator.readPrivateVenueStatus(actor,q),isReady:()=>true})(req,env);
 }
}

const privateWritesReady=e=>manualReady(e)&&e.EXCURSION_PRIVATE_DISPATCH_WRITE_ENABLED==='true'&&e.EXCURSION_STANDARD_DRIVER_READY==='true'&&e.EXCURSION_STANDARD_FALLBACK_READY==='true'&&!!ownerEmail(e);
// Separately named binding for writes; the previously released read service
// continues to reject every mutation, even after this gate is enabled.
export class PrivateDispatchWrites extends WorkerEntrypoint {
 async fetch(req){
  const env=normalizeProductionEnv(this.env);
  if(!privateWritesReady(env))return hidden();
  try{
   const origin=env.EXCURSION_RIDER_ORIGIN,actor={id:ownerEmail(env),role:'owner'},authenticate=async()=>actor;
   const coordinator=standardBookingCoordinatorBinding(env);
   const resolveWindow=createVerifiedStandardWindowResolver({bufferMinutes:intConfig(env.EXCURSION_STANDARD_BUFFER_MINUTES)});
   function routeResolver(){return createGoogleStandardRouteResolver({routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),hq:{lat:35.31810,lng:-97.49453},eventPlaceIds:parseIds(env.EXCURSION_EVENT_PLACE_IDS),airportPlaceIds:parseIds(env.EXCURSION_AIRPORT_PLACE_IDS||'[]'),reserveBudget:({owner,calls})=>owner==='rider-admin-manual'?coordinator.reserveOwnerManualRouteBudget(actor,calls):false,resolvePositionOrigin:createTrustedManualPosition({locationService:env.DRIVER_LOCATION})})}
   return createPrivateDispatchWriteHost({origin,isReady:privateWritesReady,
    manualExcursion:(r,e)=>{
     if(!ownerManualExcursionReady(e))return hidden();
     const venues=reviewedExcursionVenues(env.EXCURSION_REVIEWED_VENUES),resolvePricing=createProductionExcursionPricing({venues,routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),hq:{lat:35.31810,lng:-97.49453},reserveBudget:({owner,calls})=>owner==='rider-admin-manual'?coordinator.reserveOwnerManualRouteBudget(actor,calls):false});
     return createManualExcursionHost({origin,authenticate,isReady:ownerManualExcursionReady,service:createManualExcursionService({coordinator,resolvePricing,resolveReviewedRider:(a,phone)=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).resolveManualRider(a,phone)})})(r,e);
    },
    timingExcursion:createOperationalAdminHost({origin,authenticateOwner:authenticate}),
    cancellationExcursion:createExcursionCancellationHost({origin,role:'owner',authenticate,isReady:paymentReady,dispatch:(a,command)=>coordinator.executeExcursionCancellation(a,command)}),
    manual:(r,e)=>createManualStandardBookingHost({origin,authenticate,isReady:privateWritesReady,service:createManualStandardBookingService({coordinator,resolveRoute:routeResolver(),resolveReviewedRider:(a,phone)=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).resolveManualRider(a,phone)})})(r,e),
    edit:(r,e)=>createSecureStandardEditHost({origin,authenticate,isReady:privateWritesReady,service:createSecureStandardEditService({coordinator,resolveRoute:routeResolver(),resolveWindow,reviewedContactAvailable:true})})(r,e),
    paymentReview:createProductionSharedPaymentHost({origin,authenticate,dispatch:(a,b)=>coordinator.runSharedPayment(a,b)}),
    amendExcursion:createOwnerExcursionReviewHost({origin,authenticate,isReady:ownerReviewReady,dispatch:(a,c)=>coordinator.executeOwnerExcursionReview(a,c)}),
    transition:createStandardDriverBookingHost({origin,authenticate,coordinator:env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY),isReady:privateWritesReady,resolveWindow})
   })(req,env);
  }catch{return fail()}
 }
}

export default {
 async fetch(req,env,ctx){
  try{env=normalizeProductionEnv(env)}catch{return fail()}
  if(!production(env))return hidden();
  try{
   const u=new URL(req.url),origin=env.EXCURSION_RIDER_ORIGIN;
   if(u.pathname===venueSquareWebhookPath){
    const live=venueProviderEnabled(env),preflight=venuePreflightEnabled(env);
    if((!live&&!preflight)||!env.EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY)return hidden();
    // During preflight only signature/schema are tested, never ledger writes.
    return createVenueSquareWebhook({origin,secret:env.EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY,dispatch:live?event=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).venueSquareEvent(event):async()=>({status:'preflight_only'})})(req);
   }
   const preflight=await productionQuoPreflight(req,env);if(preflight)return preflight;
   const authenticate=createProductionOwnerAuthenticator({ctx,env,request:req});
   if(u.pathname==='/secure-admin/rider-identity-review'){
    if(u.origin!==env.EXCURSION_IDENTITY_ADMIN_ORIGIN||u.search||req.method!=='POST'||req.headers.get('Origin')!==u.origin||req.headers.get('Sec-Fetch-Site')==='cross-site'||!productionRiderAuthReady(env))return hidden();
    const actor=await authenticate();if(!ownerMatches(actor,env))return hidden();
    let input;try{input=await readReview(req)}catch{return Response.json({error:'invalid review'},{status:400,headers:{'Cache-Control':'no-store'}})}
    return Response.json(await env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).approveExisting(actor,input),{headers:{'Cache-Control':'no-store, private'}});
   }
   if(u.pathname==='/secure-admin/migration'||(req.method==='GET'&&u.pathname==='/secure-admin/migration/'))return createProductionMigrationHost({origin,authenticate,identityReview:(actor,b)=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).precutoverIdentityReview(actor,b),runMapsSmoke:actor=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_MAPS_SMOKE_OBJECT).runMapsSmoke(actor),execute:(actor,b)=>runProductionMigration({env,actor,action:b.action,expected:b,commitBookings:(a,plan)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).importLegacyStandardSnapshot(a,plan),applyIdentityReviews:(a,profileDigest)=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).precutoverIdentityReview(a,{action:'identity_apply',profileDigest})})})(req,env);
   const loadPage=createProductionStaticPageLoader(env);
   if(['/secure-admin/command-center','/secure-admin/driver'].includes(u.pathname))return createDriverPageRelease({origin,loadPage,authenticate})(req,env);
   if(u.pathname===venueManagerPath){
    if(!standardReady(env))return hidden();
    return createVenueAccountManagerHost({origin,authenticate,dispatch:(actor,cmd)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).venueAccountManager(actor,cmd)})(req,env);
   }
   if(u.pathname===venueOwnerPath){
    if(!standardReady(env))return hidden();
    return createVenueOwnerHost({origin,authenticate,listInquiries:async actor=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).reviewedVenueInquiries(actor,await env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).listVenueInquiries(actor)),dispatch:(actor,cmd)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).runVenueCommand(actor,cmd)})(req,env);
   }
   if(u.pathname==='/secure-admin/finance'){
    if(!paymentReady(env)||u.origin!==origin||req.method!=='GET'||req.headers.get('Sec-Fetch-Site')==='cross-site')return hidden();
    const actor=await authenticate(req,env);if(!ownerMatches(actor,env))return hidden();
    const after=u.searchParams.get('after')??'',raw=u.searchParams.get('limit')??'25';
    if(after.length>200||!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100||[...u.searchParams.keys()].some(k=>!['after','limit'].includes(k))||['after','limit'].some(k=>u.searchParams.getAll(k).length>1))return Response.json({error:'invalid page'},{status:400,headers:{'Cache-Control':'no-store'}});
    return Response.json(await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).readFinancePage(actor,{after,limit:Number(raw)}),{headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
   }
   if(u.pathname===SHARED_PAYMENT_PATH)return createProductionSharedPaymentHost({origin,authenticate,dispatch:(actor,b)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).runSharedPayment(actor,b)})(req,env);
   if(u.pathname==='/secure-admin/excursions/pickup-travel'){
    if(!ownerReviewReady(env)||u.origin!==origin||u.search||req.method!=='POST'||req.headers.get('Origin')!==origin||req.headers.get('Sec-Fetch-Site')==='cross-site'||!req.headers.get('Content-Type')?.startsWith('application/json'))return hidden();
    const actor=await authenticate(req,env);if(!ownerMatches(actor,env))return hidden();
    const raw=await req.text();if(raw.length>512)return hidden();const b=JSON.parse(raw);
    if(!b||Object.keys(b).length!==1||typeof b.id!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(b.id))return hidden();
    const value=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).estimatePickupTravel(actor,b.id);
    return Response.json(value,{headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
   }
   if(u.pathname==='/secure-admin/excursions/manual'){
    if(!ownerManualExcursionReady(env))return hidden();
    const coordinator=standardBookingCoordinatorBinding(env),venues=reviewedExcursionVenues(env.EXCURSION_REVIEWED_VENUES);
    const resolvePricing=createProductionExcursionPricing({venues,routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),hq:{lat:35.31810,lng:-97.49453},reserveBudget:({owner,calls})=>owner==='rider-admin-manual'?coordinator.reserveOwnerManualRouteBudget({id:ownerEmail(env),role:'owner'},calls):false});
    const service=createManualExcursionService({coordinator,resolvePricing,resolveReviewedRider:(actor,phone)=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).resolveManualRider(actor,phone)});
    return createManualExcursionHost({origin,authenticate,service,isReady:ownerManualExcursionReady})(req,env);
   }
   if(u.pathname==='/secure-admin/driver/checkout')return createStandardHostedPaymentHost({origin,role:'owner',authenticate,dispatch:(actor,command)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).runStandardHostedPayment(actor,command)})(req,env);
   if(['/secure-admin/driver/payment','/secure-admin/driver/settlement'].includes(u.pathname)){
    if(!standardSettlementEnabled(env))return hidden();
    return createProductionStandardSettlementHost({origin,authenticate,coordinator:env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY)})(req,env);
   }
   let routeDriver;
   if(['/secure-admin/standard-bookings/manual','/secure-admin/standard-bookings/edit'].includes(u.pathname)){
    if(!manualReady(env))return hidden();
    const coordinator=standardBookingCoordinatorBinding(env),resolvePositionOrigin=createTrustedManualPosition({locationService:env.DRIVER_LOCATION});
    const resolveRoute=createGoogleStandardRouteResolver({routeTransport:createPrivateRouteTransport(env.PRIVATE_ROUTING),hq:{lat:35.31810,lng:-97.49453},eventPlaceIds:parseIds(env.EXCURSION_EVENT_PLACE_IDS),airportPlaceIds:parseIds(env.EXCURSION_AIRPORT_PLACE_IDS||'[]'),reserveBudget:({owner,calls})=>owner==='rider-admin-manual'?coordinator.reserveOwnerManualRouteBudget({id:ownerEmail(env),role:'owner'},calls):false,resolvePositionOrigin});
    if(u.pathname==='/secure-admin/standard-bookings/edit'){
     if(env.EXCURSION_STANDARD_FALLBACK_READY!=='true')return hidden();
     const service=createSecureStandardEditService({coordinator,resolveRoute,reviewedContactAvailable:true,resolveWindow:createVerifiedStandardWindowResolver({bufferMinutes:intConfig(env.EXCURSION_STANDARD_BUFFER_MINUTES)})});
     return createSecureStandardEditHost({origin,authenticate,service,isReady:e=>manualReady(e)&&e.EXCURSION_STANDARD_FALLBACK_READY==='true'})(req,env);
    }
    const service=createManualStandardBookingService({coordinator,resolveRoute,resolveReviewedRider:(actor,phone)=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).resolveManualRider(actor,phone)});
    return createManualStandardBookingHost({origin,authenticate,service,isReady:manualReady})(req,env);
   }
   if(standardReady(env)){
    const coordinator=env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY);
    routeDriver=createStandardDriverBookingHost({origin,authenticate,coordinator,includePushStatus:true,isReady:standardReady,resolveWindow:createVerifiedStandardWindowResolver({bufferMinutes:intConfig(env.EXCURSION_STANDARD_BUFFER_MINUTES)})});
   }
   const routeOps=createOperationalAdminHost({origin,authenticateOwner:authenticate,readBoard:(e,a)=>e.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).readOperationalBoard(a,true),ownerReviewAvailable:ownerReviewReady(env),pickupTravelAvailable:ownerReviewReady(env),cancellationAvailable:paymentReady(env),refundMaintenanceAvailable:paymentReady(env)&&env.EXCURSION_LIVE_REFUNDS_ENABLED==='true'});
   const review=createOwnerExcursionReviewHost({origin,authenticate,isReady:ownerReviewReady,dispatch:(actor,command)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).executeOwnerExcursionReview(actor,command)});
   const cancellation=createExcursionCancellationHost({origin,role:'owner',authenticate,isReady:paymentReady,dispatch:(actor,command)=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).executeExcursionCancellation(actor,command)});
   const refunds=createOwnerRefundHost({origin,authenticate,dispatch:actor=>env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).runRefundMaintenance(actor)});
   const routeOperations=(req,e)=>{const path=new URL(req.url).pathname;return path==='/secure-admin/excursions/review'?review(req,e):path==='/secure-admin/excursions/cancel'?cancellation(req,e):path==='/secure-admin/excursions/refunds'?refunds(req,e):routeOps(req,e)};
   const host=createProductionWorkerHost({origin,loadPage,routeRiderAuth:r=>env.RIDER_AUTH_PRIVATE.getByName(PRODUCTION_RIDER_AUTH_OBJECT).fetch(r),routeDriver,routeOperations});
   return await host(req,env);
  }catch{return fail()}
 }
};



export class PrivateSonaReservationLookup extends WorkerEntrypoint {
 listWindows(){if(!standardReady(normalizeProductionEnv(this.env)))throw Error('Reservation lookup disabled');return this.env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).listSonaReservationWindows()}
 protectedSmsReservation(phone,riderId){if(!standardReady(normalizeProductionEnv(this.env)))return null;return this.env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).protectedSmsReservation(phone,riderId)}

 readWindow(id){if(!standardReady(normalizeProductionEnv(this.env)))return null;return this.env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).readSonaReservationWindow(id)}
}
