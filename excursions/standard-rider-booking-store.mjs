import {approveVenuePayer,noVenueTenderEvidence,centralServiceDate,venueWeek} from './venue-billing.mjs';
import {standardFareTerms} from './production-standard-settlement.mjs';
import {standardDispatchTransition} from './standard-dispatch-cutover.mjs';
// Private durable storage, in the SAME coordinator object/transaction as dispatch slots.
// The public host never receives a storage handle. This table is not projected to KV.
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const ownerId=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const operator=v=>['owner','admin','driver'].includes(v?.role)&&typeof v.id==='string'&&v.id.trim()===v.id&&v.id.length>0&&v.id.length<=200&&!/[\u0000-\u001f\u007f]/.test(v.id);
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const states=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const allowed={REQUESTED:['ACCEPTED','CANCELLED','DECLINED'],ACCEPTED:['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED'],ENROUTE:['ARRIVED','PICKED_UP','COMPLETED','CANCELLED'],ARRIVED:['PICKED_UP','COMPLETED','CANCELLED'],PICKED_UP:['COMPLETED'],COMPLETED:[],CANCELLED:[],DECLINED:[]};
export function validateLegacySnapshotPlan(plan,now=Date.now()){
  if(plan?.ready!==true||!hash(plan.sourceDigest)||!hash(plan.planDigest)||!Array.isArray(plan.records)||plan.records.length>5000||!Array.isArray(plan.commands)||!whole(now))throw Error('Verified migration plan required');
  const ids=new Set(),accepted=new Set();
  for(const r of plan.records){
   if(!id(r?.id)||ids.has(r.id)||!hash(r.digest)||r.record?.id!==r.id||!states.has(r.record?.status)||r.record?.rider?.riderId!==r.owner||!(r.owner===null||ownerId(r.owner))||JSON.stringify(r.record).length>32768)throw Error('Invalid migration record');
   if(['ENROUTE','ARRIVED','PICKED_UP'].includes(r.record.status)||(!r.owner&&['REQUESTED','ACCEPTED'].includes(r.record.status)))throw Error('Active legacy ride requires review');
   ids.add(r.id);if(r.record.status==='ACCEPTED')accepted.add(r.id);
  }
  const commands=new Map();
  for(const c of plan.commands){if(!accepted.has(c?.id)||commands.has(c.id)||c.action!=='standard_reserve'||c.expectedRevision!==0||c.commandId!=='legacy-cutover:'+c.id)throw Error('Invalid migration protection');commands.set(c.id,c);}
  if(commands.size!==accepted.size)throw Error('Missing standard protection');
 return {commands,accepted};
}
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
export class StandardRiderBookingStore{
 constructor({storage,commitDispatch,notice=()=>{},requireFinancialTerms=false,venueStore=null,resolveVenueAccount=()=>null}){
  if(!storage?.sql||typeof storage.transactionSync!=='function'||typeof commitDispatch!=='function')throw Error('Private dispatch transaction required');
  this.storage=storage;this.sql=storage.sql;this.commitDispatch=commitDispatch;this.notice=notice;this.requireFinancialTerms=requireFinancialTerms;this.venueStore=venueStore;this.resolveVenueAccount=resolveVenueAccount;
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_rider_records (id TEXT PRIMARY KEY, rider_id TEXT NOT NULL, request_key TEXT NOT NULL, draft_hash TEXT NOT NULL, revision INTEGER NOT NULL, record TEXT NOT NULL, UNIQUE(rider_id,request_key))');
  this.sql.exec('CREATE INDEX IF NOT EXISTS standard_rider_owner_idx ON standard_rider_records(rider_id)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_pending_venue (booking_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, sponsor TEXT NOT NULL, approval TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_owner_amendments (booking_id TEXT NOT NULL, prior_revision INTEGER NOT NULL, actor_id TEXT NOT NULL, amended_ms INTEGER NOT NULL, previous_record TEXT NOT NULL, PRIMARY KEY(booking_id,prior_revision))');
  this.sql.exec('CREATE TABLE IF NOT EXISTS venue_fare_amendments (booking_id TEXT NOT NULL, prior_revision INTEGER NOT NULL, actor_id TEXT NOT NULL, amended_ms INTEGER NOT NULL, previous_approval TEXT NOT NULL, previous_canonical TEXT NOT NULL, previous_receivable TEXT, PRIMARY KEY(booking_id,prior_revision))');
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_rider_commands (command_id TEXT PRIMARY KEY, payload TEXT NOT NULL, result TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_rider_migration (slot INTEGER PRIMARY KEY CHECK(slot=1), source_digest TEXT NOT NULL, plan_digest TEXT NOT NULL, record_count INTEGER NOT NULL, accepted_count INTEGER NOT NULL)');
 }
 // Private one-time cutover. Upstream must authenticate the owner and verify
 // real source fence/drain evidence before constructing the migration plan.
 importLegacySnapshot(plan,now=Date.now()){
  const {commands,accepted}=validateLegacySnapshotPlan(plan,now);
  return this.storage.transactionSync(()=>{
   const verify=()=>{const count=this.sql.exec("SELECT COUNT(*) AS n FROM standard_rider_records WHERE request_key LIKE 'legacy:%'").toArray()[0]?.n;if(count!==plan.records.length)throw Error('Migration readback count mismatch');for(const r of plan.records){const row=this.sql.exec('SELECT rider_id,request_key,draft_hash,revision,record FROM standard_rider_records WHERE id=?',r.id).toArray()[0];if(!row||row.rider_id!==(r.owner||'unassigned')||row.request_key!=='legacy:'+r.id||row.draft_hash!==r.digest||row.revision!==1||JSON.stringify(canonical(JSON.parse(row.record)))!==JSON.stringify(canonical(r.record)))throw Error('Migration readback mismatch')}};
   const old=this.sql.exec('SELECT * FROM standard_rider_migration WHERE slot=1').toArray()[0];
   if(old){if(old.source_digest!==plan.sourceDigest||old.plan_digest!==plan.planDigest)throw Error('Migration already completed with different source');verify();return {status:'already-imported',records:old.record_count,accepted:old.accepted_count};}
   for(const r of plan.records){
    if(this.isManaged(r.id)||this.sql.exec('SELECT id FROM booking_state WHERE id=?',r.id).toArray().length)throw Error('Migration collision');
    const command=commands.get(r.id);if(command&&this.commitDispatch(command,now)?.ok!==true)throw Error('Migration dispatch conflict');
    // Unassigned closed history is driver-only until separately reviewed.
    this.sql.exec('INSERT INTO standard_rider_records VALUES (?,?,?,?,?,?)',r.id,r.owner||'unassigned','legacy:'+r.id,r.digest,1,JSON.stringify(r.record));
   }
   verify();
   this.sql.exec('INSERT INTO standard_rider_migration VALUES (1,?,?,?,?)',plan.sourceDigest,plan.planDigest,plan.records.length,accepted.size);
   return {status:'imported',records:plan.records.length,accepted:accepted.size};
  });
 }
 isManaged(bookingId){return !!this.sql.exec('SELECT id FROM standard_rider_records WHERE id=?',bookingId).toArray()[0]}
 #row(bookingId){return this.sql.exec('SELECT * FROM standard_rider_records WHERE id=?',bookingId).toArray()[0]}
 #requestRow(owner,key){return this.sql.exec('SELECT * FROM standard_rider_records WHERE rider_id=? AND request_key=?',owner,key).toArray()[0]}
 findRequest(owner,key,draftHash){
  if(!ownerId(owner)||!id(key)||!hash(draftHash))throw Error('Invalid request');
  const row=this.#requestRow(owner,key);
  return !row?null:row.draft_hash===draftHash?{status:'requested',id:row.id}:{status:'conflict'};
 }
 // Only a trusted server-side quote/verified canonical profile may construct booking.
 createOwned(owner,key,draftHash,booking){
  if(!ownerId(owner)||!id(key)||!hash(draftHash)||!id(booking?.id)||booking?.rider?.riderId!==owner||booking.status!=='REQUESTED'||booking.type!=='RESERVATION')throw Error('Invalid verified booking');
  return this.storage.transactionSync(()=>{
   const existing=this.findRequest(owner,key,draftHash);if(existing)return existing;
   if(this.isManaged(booking.id)||this.sql.exec('SELECT id FROM booking_state WHERE id=?',booking.id).toArray().length)return {status:'conflict'};
   this.sql.exec('INSERT INTO standard_rider_records VALUES (?,?,?,?,?,?)',booking.id,owner,key,draftHash,1,JSON.stringify(booking));
   this.notice('standard:'+booking.id+':request','admin_driver_live','driver_request');
   return {status:'requested',id:booking.id};
  });
 }
 // Owner-assisted requests are driver-only until a phone has a reviewed
 // canonical rider association. No phone-based implicit claim is permitted.
 findManual(actor,bookingId,draftHash){
  if(!operator(actor)||actor.role!=='owner'||!id(bookingId)||!hash(draftHash))throw Error('Invalid manual request');
  const row=this.#row(bookingId);if(!row)return null;
  return row.request_key==='manual:'+bookingId&&row.draft_hash===draftHash?{status:'requested',id:row.id}:{status:'conflict'};
 }
 createManual(actor,owner,draftHash,booking){
  if(!operator(actor)||actor.role!=='owner'||!(owner===null||ownerId(owner))||!id(booking?.id)||!hash(draftHash)||booking.rider?.riderId!==owner||booking.status!=='REQUESTED'||!['RESERVATION','ASAP'].includes(booking.type)||booking.source!=='MANUAL'||booking.rider?.partySize>4||JSON.stringify(booking).length>32768)throw Error('Invalid owner-assisted booking');
  return this.storage.transactionSync(()=>{
   const existing=this.findManual(actor,booking.id,draftHash);if(existing)return existing;
   if(this.sql.exec('SELECT id FROM booking_state WHERE id=?',booking.id).toArray()[0])return {status:'conflict'};
   this.sql.exec('INSERT INTO standard_rider_records VALUES (?,?,?,?,?,?)',booking.id,owner||'unassigned','manual:'+booking.id,draftHash,1,JSON.stringify(booking));
   return {status:'requested',id:booking.id};
  });
 }
 // Same-day actual-service import. Both transient REQUESTED revisions
 // and its canonical completion/receivable live in one SQLite transaction.
 // It never creates a prospective slot, notification or rider ownership.
 findHistoricalVenue(actor,bookingId,draftHash,sourceReference){
  if(!operator(actor)||actor.role!=='owner'||!id(bookingId)||!hash(draftHash)||typeof sourceReference!=='string'||!/^AC[A-Za-z0-9_-]{1,126}$/.test(sourceReference))throw Error('Verified historical import required');
  const row=this.#row(bookingId);if(!row)return null;
  const r=JSON.parse(row.record),link=this.sql.exec('SELECT booking_id FROM venue_inquiry_links WHERE inquiry_id=?',sourceReference).toArray()[0];
  const journal=this.sql.exec('SELECT booking_id FROM venue_receivables WHERE booking_id=?',bookingId).toArray()[0];
  return row.request_key==='historical:'+sourceReference&&row.draft_hash===draftHash&&r.status==='COMPLETED'&&link?.booking_id===bookingId&&journal?{status:'completed',id:bookingId,revision:row.revision,replayed:true}:{status:'conflict'};
 }
 importHistoricalVenue(actor,{booking,draftHash,sourceReference,serviceDate,sponsor}={},now=Date.now(),trustedVenue){
  const bookingId=booking?.id;
  if(!operator(actor)||actor.role!=='owner'||!id(bookingId)||!hash(draftHash)||typeof sourceReference!=='string'||!/^AC[A-Za-z0-9_-]{1,126}$/.test(sourceReference)||!whole(now)||centralServiceDate(now)!==serviceDate||!this.requireFinancialTerms||!this.venueStore||trustedVenue?.active!==true||trustedVenue.id!==sponsor?.accountId||sponsor.inquiryId!==sourceReference||sponsor.requesterVerified!==true||sponsor.sponsorshipConfirmed!==true||!whole(sponsor.reviewedFareCents)||sponsor.reviewedFareCents<=0||booking.source!=='MANUAL'||booking.type!=='ASAP'||booking.status!=='REQUESTED'||booking.scheduledFor!==null||booking.rider?.riderId!==null||booking.metadata?.venueSponsorshipRequired!==true||booking.metadata?.historicalSourceReference!==sourceReference||booking.metadata?.historicalRouteEstimate!==true||booking.pricing?.estimate!==sponsor.reviewedFareCents/100||booking.metadata?.paymentPreference!==undefined||centralServiceDate(Date.parse(booking.createdAt))!==serviceDate||JSON.stringify(booking).length>32768)return {status:'conflict'};
  return this.storage.transactionSync(()=>{
   const old=this.findHistoricalVenue(actor,bookingId,draftHash,sourceReference);if(old)return old;
   if(this.sql.exec('SELECT id FROM booking_state WHERE id=?',bookingId).toArray().length||this.sql.exec('SELECT booking_id FROM venue_inquiry_links WHERE inquiry_id=?',sourceReference).toArray().length||this.sql.exec('SELECT booking_id FROM venue_fare_amendment_inquiries WHERE inquiry_id=?',sourceReference).toArray().length||this.sql.exec('SELECT account_id FROM venue_billing_batches WHERE account_id=? AND period_start=?',sponsor.accountId,venueWeek(serviceDate).start).toArray().length)return {status:'conflict'};
   // An earlier manual booking might lack the source reference. Fail closed
   // on same-day matching actual venue route, not a second bill for it.
   const possible=this.sql.exec("SELECT record FROM standard_rider_records WHERE lower(trim(json_extract(record,'$.pickup.address')))=lower(trim(?)) AND lower(trim(json_extract(record,'$.dropoff.address')))=lower(trim(?)) LIMIT 100",booking.pickup.address,booking.dropoff.address).toArray();
   if(possible.some(x=>{const r=JSON.parse(x.record);return r.metadata?.venueSponsorshipRequired===true&&centralServiceDate(Date.parse(r.createdAt))===serviceDate}))return {status:'conflict'};
   this.sql.exec('INSERT INTO standard_rider_records VALUES (?,?,?,?,?,?)',bookingId,'unassigned','historical:'+sourceReference,draftHash,1,JSON.stringify(booking));
   const assigned=this.#transition(this.#row(bookingId),'REQUESTED',{actor,commandId:'historical-payer:'+bookingId,now,bufferOverride:false,sponsor,trustedVenue});
   if(assigned?.status!=='updated')throw Error('Historical payer assignment rejected');
   const completed=this.#transition(this.#row(bookingId),'COMPLETED',{actor,commandId:'historical-completion:'+bookingId,now,bufferOverride:false,sponsor,trustedVenue,reconcileServiceDate:serviceDate});
   if(completed?.status!=='updated')throw Error('Historical completion rejected');
   return {status:'completed',id:bookingId,revision:completed.revision};
  });
 }
 editDriver(actor,{id:bookingId,expectedRevision,commandId,changes,window}={},now=Date.now(),verifiedContactOwner=null){
  if(!operator(actor)||actor.role!=='owner'||!id(bookingId)||!id(commandId)||!whole(expectedRevision)||!whole(now)||!changes||Object.keys(changes).some(k=>!['pickup','dropoff','stops','scheduledFor','type','rider','metadata','metrics','pricing','terms'].includes(k)))return {status:'conflict'};
  const payload=JSON.stringify({actor:actor.id,bookingId,expectedRevision,changes});
  return this.storage.transactionSync(()=>{
   const replay=this.sql.exec('SELECT * FROM standard_rider_commands WHERE command_id=?',commandId).toArray()[0];
   if(replay)return replay.payload===payload?JSON.parse(replay.result):{status:'conflict'};
   const row=this.#row(bookingId);if(!row)return {status:'not_found'};if(row.revision!==expectedRevision)return {status:'conflict'};
   const before=JSON.parse(row.record),{terms,...recordChanges}=changes,after={...before,...recordChanges,updatedAt:new Date(now).toISOString()};
   if(after.rider?.riderId!==before.rider?.riderId||(after.rider?.phone!==before.rider?.phone&&!(before.metadata?.venueSponsorshipRequired!==true&&!this.venueStore?.approval(bookingId)&&/^\d{10}$/.test(after.rider?.phone)&&(before.source==='MANUAL'&&row.rider_id==='unassigned'&&before.rider?.riderId==null||verifiedContactOwner!==null&&verifiedContactOwner===row.rider_id&&verifiedContactOwner===before.rider?.riderId)))||!['RESERVATION','ASAP'].includes(after.type)||!['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED'].includes(before.status))return {status:'conflict'};
   if(!['COMPLETED','CANCELLED','DECLINED'].includes(before.status)&&after.rider?.partySize!==before.rider?.partySize&&after.rider?.partySize>4)return {status:'conflict'};
   if(before.metadata?.venueSponsorshipRequired===true&&after.metadata?.venueSponsorshipRequired!==true)return {status:'conflict'};
   if(after.metadata?.passengerPhone!==before.metadata?.passengerPhone&&((before.metadata?.venueSponsorshipRequired!==true&&!this.venueStore?.approval(bookingId))||typeof after.metadata?.passengerPhone!=='string'||after.metadata.passengerPhone!==''&&!/^\d{10}$/.test(after.metadata.passengerPhone)))return {status:'conflict'};
   const routeKey=b=>JSON.stringify([b.type,b.scheduledFor,b.pickup,b.dropoff,b.stops,b.metrics,b.pricing,b.metadata?.verifiedPositioningMinutes]);
   const routeChanged=routeKey(before)!==routeKey(after);
   if(terms!==undefined){
    if(routeChanged||this.venueStore?.approval(bookingId)||!terms||Object.keys(terms).length===0||Object.keys(terms).some(k=>!['fareCents','paymentMethod'].includes(k))||(Object.hasOwn(terms,'fareCents')&&!whole(terms.fareCents))||(Object.hasOwn(terms,'paymentMethod')&&!['square','cash','cash_app','venmo'].includes(terms.paymentMethod)))return {status:'conflict'};
    if(before.metadata?.venueSponsorshipRequired===true&&(before.status!=='REQUESTED'||Object.keys(terms).length!==1||!whole(terms.fareCents)||terms.fareCents===0||!noVenueTenderEvidence(this.sql,bookingId)||this.sql.exec('SELECT booking_id FROM reservation_payment_attempts WHERE booking_id=?',bookingId).toArray().length))return {status:'conflict'};
    const canonical=this.sql.exec('SELECT revision FROM booking_state WHERE id=?',bookingId).toArray()[0];
    if(canonical){if(this.commitDispatch({id:bookingId,action:'standard_correct_terms',expectedRevision:canonical.revision,commandId:'standard-terms:'+commandId,input:terms},now,{ownerCorrection:true})?.ok!==true)return {status:'conflict'};}
    else if(before.status!=='REQUESTED')return {status:'conflict'};
    if(Object.hasOwn(terms,'fareCents')){after.pricing={...before.pricing,estimate:terms.fareCents/100};after.metadata={...after.metadata,estimateFare:terms.fareCents/100};}
    if(Object.hasOwn(terms,'paymentMethod'))after.metadata={...after.metadata,paymentPreference:terms.paymentMethod==='square'?'card':terms.paymentMethod};
   }
   const venue=this.venueStore?.approval(bookingId);
   const historical=['COMPLETED','CANCELLED','DECLINED'].includes(before.status);
   if(routeChanged&&historical){
    // Historical itinerary corrections do not reopen dispatch slots or alter settled terms.
    if(after.type!==before.type||after.scheduledFor!==before.scheduledFor)return {status:'conflict'};
    after.pricing=before.pricing;
    after.metadata={...before.metadata,notes:after.metadata?.notes,luggageCount:after.metadata?.luggageCount,manualTimeText:after.metadata?.manualTimeText};
   }else if(routeChanged&&!['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP'].includes(before.status))return {status:'conflict'};
   if(routeChanged&&venue&&!historical&&Math.round(after.pricing?.estimate*100)!==venue.approval.fareCents)return {status:'conflict'};
   const activeAmendment=['ENROUTE','ARRIVED','PICKED_UP'].includes(before.status);
   if(routeChanged&&activeAmendment){
    if(!window||after.type!==before.type||after.scheduledFor!==before.scheduledFor)return {status:'conflict'};
    // Canonical coordinator validates revised fare against existing payment evidence.
    if(!this.requireFinancialTerms&&JSON.stringify(after.pricing)!==JSON.stringify(before.pricing))return {status:'conflict'};
   }
   if(routeChanged&&(before.status==='ACCEPTED'||activeAmendment)){
    const revision=this.sql.exec('SELECT revision FROM booking_state WHERE id=?',bookingId).toArray()[0]?.revision||0;
    let command;try{command=standardDispatchTransition({before,after,window,revision,commandId:'standard-edit:'+commandId,now})}catch{return {status:'conflict'};}
    if(command?.action!==(activeAmendment?'standard_extend_active':'standard_reschedule'))return {status:'conflict'};
    if(this.requireFinancialTerms){const current=JSON.parse(this.sql.exec('SELECT record FROM booking_state WHERE id=?',bookingId).toArray()[0]?.record||'null');if(!current||!whole(current.fareCents))return {status:'conflict'};try{command.input.fareCents=venue?venue.approval.fareCents:standardFareTerms(after,current.paymentMethod).fareCents}catch{return {status:'conflict'}}}
    if(this.commitDispatch(command,now,{ownerCorrection:true})?.ok!==true)return {status:'conflict'};
   }
   const revision=row.revision+1,result={status:'updated',revision};
   this.sql.exec('INSERT INTO standard_owner_amendments VALUES (?,?,?,?,?)',bookingId,row.revision,actor.id,now,row.record);
   this.sql.exec('DELETE FROM standard_pending_venue WHERE booking_id=?',bookingId);
   this.sql.exec('UPDATE standard_rider_records SET revision=?,record=? WHERE id=?',revision,JSON.stringify(after),bookingId);
   this.sql.exec('INSERT INTO standard_rider_commands VALUES (?,?,?)',commandId,payload,JSON.stringify(result));return result;
  });
 }
 readOwned(owner,bookingId){
  if(!ownerId(owner)||!id(bookingId))return null;
  const row=this.#row(bookingId);return row?.rider_id===owner?JSON.parse(row.record):null;
 }
 listOwned(owner){
  if(!ownerId(owner))throw Error('Invalid owner');
  return this.sql.exec('SELECT record FROM standard_rider_records WHERE rider_id=? ORDER BY json_extract(record,\'$.createdAt\') DESC,id DESC LIMIT 200',owner).toArray().map(r=>JSON.parse(r.record));
 }
 #venueOwnerView(actor,bookingId){
  if(actor.role!=='owner'||!this.venueStore)return {};
  const venue=this.venueStore.approval(bookingId);
  if(!venue){
   const pending=this.sql.exec('SELECT * FROM standard_pending_venue WHERE booking_id=?',bookingId).toArray()[0];
   const booking=this.#row(bookingId);
   if(!pending||!booking||pending.revision!==booking.revision||JSON.parse(booking.record).status!=='REQUESTED')return {};
   const approval=JSON.parse(pending.approval);
   return {venuePending:{accountId:approval.accountId,approvedFareCents:approval.fareCents,status:'pending_acceptance'}};
  }
  const journal=this.sql.exec('SELECT state FROM venue_receivables WHERE booking_id=?',bookingId).toArray()[0];
  const allocation=this.sql.exec('SELECT state FROM venue_invoice_allocations WHERE booking_id=?',bookingId).toArray()[0];
  return {venueBilling:{accountId:venue.approval.accountId,approvedFareCents:venue.approval.fareCents,status:allocation?.state??journal?.state??'approved'}};
 }
 // For a trusted driver gateway only. Existing UI can retain its legacy record shape.
 listDriver(actor){
  if(!operator(actor))return null;
  return this.sql.exec("SELECT revision,record FROM standard_rider_records ORDER BY CASE WHEN json_extract(record,'$.status') IN ('COMPLETED','CANCELLED','DECLINED') THEN 1 ELSE 0 END,json_extract(record,'$.updatedAt') DESC,id DESC LIMIT 200").toArray().map(r=>{const booking=JSON.parse(r.record);return {revision:r.revision,booking:{...booking,...this.#venueOwnerView(actor,booking.id)}}});
 }
 readDriver(actor,bookingId){
  if(!operator(actor)||!id(bookingId))return null;
  const row=this.#row(bookingId);return row?{revision:row.revision,booking:{...JSON.parse(row.record),...this.#venueOwnerView(actor,bookingId)}}:null;
 }
 #correctVenueFare(row,{actor,status,sponsor,trustedVenue,now,commandId}){
  const before=JSON.parse(row.record),prior=this.venueStore?.approval(row.id),fare=sponsor?.reviewedFareCents;
  const account=trustedVenue===undefined?this.resolveVenueAccount(sponsor?.accountId):trustedVenue;
  if(actor?.role!=='owner'||!this.requireFinancialTerms||!prior||account?.active!==true||account.id!==prior.approval.accountId||sponsor.accountId!==account.id||sponsor.requesterVerified!==true||sponsor.sponsorshipConfirmed!==true||!whole(fare)||fare===0||status!==before.status||!['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED'].includes(status)||!noVenueTenderEvidence(this.sql,row.id)||this.sql.exec('SELECT booking_id FROM reservation_payment_attempts WHERE booking_id=?',row.id).toArray().length)return {status:'conflict'};
  const canonical=this.sql.exec('SELECT revision,record FROM booking_state WHERE id=?',row.id).toArray()[0];
  const old=canonical?JSON.parse(canonical.record):null;
  if(!old||old.payerKind!=='venue'||old.fareCents!==prior.approval.fareCents||old.paidCents!==0)return {status:'conflict'};
  const receivable=this.sql.exec('SELECT record,state,period_start FROM venue_receivables WHERE booking_id=?',row.id).toArray()[0];
  if(status==='COMPLETED'){
   if(!receivable||receivable.state!=='unbilled'||JSON.parse(receivable.record).fareCents!==old.fareCents||this.sql.exec('SELECT account_id FROM venue_billing_batches WHERE account_id=? AND period_start=?',account.id,receivable.period_start).toArray().length)return {status:'conflict'};
  }else if(receivable)return {status:'conflict'};
  if(this.sql.exec('SELECT booking_id FROM venue_invoice_allocations WHERE booking_id=?',row.id).toArray().length)return {status:'conflict'};
  const inquiry=sponsor.inquiryId;
  if(inquiry!==undefined&&(!/^(?:AC[A-Za-z0-9_-]{1,126}|MANUAL-[a-f0-9]{64})$/.test(inquiry)||[...this.sql.exec('SELECT booking_id FROM venue_inquiry_links WHERE inquiry_id=?',inquiry).toArray(),...this.sql.exec('SELECT booking_id FROM venue_fare_amendment_inquiries WHERE inquiry_id=?',inquiry).toArray()].some(r=>r.booking_id!==row.id)))return {status:'conflict'};
  const result=this.commitDispatch({id:row.id,action:'standard_correct_venue_fare',expectedRevision:canonical.revision,commandId,input:{fareCents:fare}},now,{ownerVenueFareCorrection:true});
  if(result?.ok!==true)return {status:'conflict'};
  const revision=row.revision+1,approval={...prior.approval,fareCents:fare,correctedAt:now,correctedBy:actor.id,correctedRevision:revision};
  // The original approval, canonical financial record and unbilled journal
  // survive in the audit trail. Frozen/provider-allocated invoices never change.
  this.sql.exec('INSERT INTO venue_fare_amendments VALUES (?,?,?,?,?,?,?)',row.id,row.revision,actor.id,now,JSON.stringify(prior),canonical.record,receivable?.record??null);
  this.sql.exec('UPDATE venue_payer_approvals SET approval=? WHERE booking_id=?',JSON.stringify(approval),row.id);
  if(receivable)this.sql.exec('UPDATE venue_receivables SET record=? WHERE booking_id=?',JSON.stringify({...JSON.parse(receivable.record),fareCents:fare,correctedAt:now,correctedBy:actor.id,correctedRevision:revision}),row.id);
  if(inquiry!==undefined)this.sql.exec('INSERT OR IGNORE INTO venue_fare_amendment_inquiries VALUES (?,?)',inquiry,row.id);
  const after={...before,pricing:{...before.pricing,estimate:fare/100},metadata:{...before.metadata,estimateFare:fare/100},updatedAt:new Date(now).toISOString()};
  this.sql.exec('INSERT INTO standard_owner_amendments VALUES (?,?,?,?,?)',row.id,row.revision,actor.id,now,row.record);
  this.sql.exec('UPDATE standard_rider_records SET revision=?,record=? WHERE id=?',revision,JSON.stringify(after),row.id);
  return {status:'updated',revision};
 }
 #transition(row,nextStatus,{commandId,window,now,fareCents,paymentMethod,ownerCanOverrideCompletedStandardBuffer=false,bufferOverride=false,actor,sponsor,trustedVenue,reconcileServiceDate}){
  const before=JSON.parse(row.record);
  const pending=this.sql.exec('SELECT * FROM standard_pending_venue WHERE booking_id=?',row.id).toArray()[0];
  if(reconcileServiceDate!==undefined){
   if(actor?.role!=='owner'||nextStatus!=='COMPLETED'||before.status!=='REQUESTED'||before.source!=='MANUAL'||before.type!=='ASAP'||before.scheduledFor!=null||before.metadata?.venueSponsorshipRequired!==true||!pending||pending.revision!==row.revision||!sponsor||pending.sponsor!==JSON.stringify(canonical(sponsor))||window!==undefined||fareCents!==undefined||paymentMethod!==undefined||bufferOverride||!this.venueStore||!this.requireFinancialTerms||this.venueStore.approval(row.id)||!noVenueTenderEvidence(this.sql,row.id))return {status:'conflict'};
   let approval;
   try{
    if(reconcileServiceDate!==centralServiceDate(now)||reconcileServiceDate!==centralServiceDate(Date.parse(before.createdAt)))return {status:'conflict'};
    approval=approveVenuePayer({actor,booking:before,revision:row.revision,account:trustedVenue===undefined?this.resolveVenueAccount(sponsor.accountId):trustedVenue?.id===sponsor.accountId?trustedVenue:null,requesterVerified:sponsor.requesterVerified,sponsorshipConfirmed:sponsor.sponsorshipConfirmed,reviewedFareCents:sponsor.reviewedFareCents,now});
   }catch{return {status:'conflict'}}
   const applied=this.commitDispatch({id:row.id,action:'standard_reconcile_venue',expectedRevision:0,commandId,input:{fareCents:approval.fareCents,serviceDate:reconcileServiceDate,verifiedBy:actor.id}},now,{ownerVenueReconciliation:true});
   if(applied?.ok!==true)return {status:'conflict'};
   const revision=row.revision+1,after={...before,status:'COMPLETED',updatedAt:new Date(now).toISOString(),metadata:{...before.metadata,historicalCompletion:{serviceDate:reconcileServiceDate,reconciledAt:now}}};
   this.venueStore.recordApproval(approval,sponsor.inquiryId);
   this.venueStore.journalReconciled({actor,approval,before,after:{...after,canonical:applied.booking},completionRevision:revision,serviceDate:reconcileServiceDate,reconciledAt:now,financialEvidenceClear:noVenueTenderEvidence(this.sql,row.id)});
   this.sql.exec('DELETE FROM standard_pending_venue WHERE booking_id=?',row.id);
   this.sql.exec('UPDATE standard_rider_records SET revision=?,record=? WHERE id=?',revision,JSON.stringify(after),row.id);
   return {status:'updated',revision};
  }
  if(nextStatus==='REQUESTED'){
   // Sponsor-only command: no reservation, rider payment, or receivable.
   if(before.status!=='REQUESTED'||before.metadata?.venueSponsorshipRequired!==true||!sponsor||pending||window!==undefined||fareCents!==undefined||paymentMethod!==undefined||bufferOverride||!this.venueStore||!this.requireFinancialTerms||this.venueStore.approval(row.id)||!noVenueTenderEvidence(this.sql,row.id))return {status:'conflict'};
   let approval;
   try{approval=approveVenuePayer({actor,booking:before,revision:row.revision,account:trustedVenue===undefined?this.resolveVenueAccount(sponsor.accountId):trustedVenue?.id===sponsor.accountId?trustedVenue:null,requesterVerified:sponsor.requesterVerified,sponsorshipConfirmed:sponsor.sponsorshipConfirmed,reviewedFareCents:sponsor.reviewedFareCents,now})}catch{return {status:'conflict'};}
   const revision=row.revision+1;
   this.sql.exec('INSERT INTO standard_pending_venue VALUES (?,?,?,?)',row.id,revision,JSON.stringify(canonical(sponsor)),JSON.stringify(approval));
   this.sql.exec('UPDATE standard_rider_records SET revision=? WHERE id=?',revision,row.id);
   return {status:'updated',revision};
  }
  if(nextStatus==='ACCEPTED'&&['REQUESTED','COMPLETED','CANCELLED','DECLINED'].includes(before.status)&&before.rider?.partySize>4)return {status:'conflict'};
  if(nextStatus==='ACCEPTED'&&pending&&(pending.revision!==row.revision||!sponsor||pending.sponsor!==JSON.stringify(canonical(sponsor))))return {status:'conflict'};
  const approvedVenue=this.venueStore?.approval(row.id);
  const activeCorrection=actor?.role==='owner'&&['ENROUTE','ARRIVED','PICKED_UP'].includes(before.status)&&['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP'].indexOf(nextStatus)>=0&&['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP'].indexOf(nextStatus)<['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP'].indexOf(before.status)&&(!approvedVenue&&before.metadata?.venueSponsorshipRequired!==true||approvedVenue?.serviceStartMs===null&&before.status!=='PICKED_UP'&&noVenueTenderEvidence(this.sql,row.id));
  const closedLabelCorrection=actor?.role==='owner'&&['CANCELLED','DECLINED'].includes(before.status)&&['CANCELLED','DECLINED'].includes(nextStatus)&&before.status!==nextStatus&&!this.venueStore?.approval(row.id);
  const reopenCorrection=actor?.role==='owner'&&['COMPLETED','CANCELLED','DECLINED'].includes(before.status)&&nextStatus==='ACCEPTED'&&!this.venueStore?.approval(row.id)&&before.metadata?.venueSponsorshipRequired!==true;
  if(!states.has(nextStatus)||(!allowed[before.status]?.includes(nextStatus)&&!activeCorrection&&!closedLabelCorrection&&!reopenCorrection))return {status:'conflict'};
  const lockRevision=this.sql.exec('SELECT revision FROM booking_state WHERE id=?',row.id).toArray()[0]?.revision||0;
  const after={...before,status:nextStatus,updatedAt:new Date(now).toISOString()};
  let venueApproval;
  const existingVenue=this.venueStore?.approval(row.id);
  if(nextStatus==='ACCEPTED'&&before.metadata?.venueSponsorshipRequired===true&&sponsor===undefined&&!activeCorrection)return {status:'conflict'};
  if(sponsor!==undefined){
   if(existingVenue||nextStatus!=='ACCEPTED'||before.status!=='REQUESTED'||fareCents!==undefined||paymentMethod!==undefined||!this.venueStore||!this.requireFinancialTerms||!noVenueTenderEvidence(this.sql,row.id))return {status:'conflict'};
   try{venueApproval=approveVenuePayer({actor,booking:before,revision:row.revision,account:trustedVenue===undefined?this.resolveVenueAccount(sponsor.accountId):trustedVenue?.id===sponsor.accountId?trustedVenue:null,requesterVerified:sponsor.requesterVerified,sponsorshipConfirmed:sponsor.sponsorshipConfirmed,reviewedFareCents:sponsor.reviewedFareCents,now})}catch{return {status:'conflict'};}
  }
  if(existingVenue&&nextStatus==='COMPLETED'&&(actor?.role!=='owner'||before.status!=='PICKED_UP'||existingVenue.serviceStartMs===null||!noVenueTenderEvidence(this.sql,row.id)))return {status:'conflict'};
  let command;
  try{command=closedLabelCorrection?null:standardDispatchTransition({before,after,window,revision:lockRevision,commandId,now});
   if(reopenCorrection&&lockRevision===0){
    if(before.status==='COMPLETED'||!noVenueTenderEvidence(this.sql,row.id)||this.sql.exec('SELECT booking_id FROM reservation_payment_attempts WHERE booking_id=?',row.id).toArray().length)return {status:'conflict'};
    command={...command,action:'standard_reserve'};
   }
  }catch{return {status:'conflict'}}
  if(venueApproval){
   if(command?.action!=='standard_reserve')return {status:'conflict'};
   command.input={...command.input,fareCents:venueApproval.fareCents,payerKind:'venue'};
  }else if(command?.action==='standard_reserve'&&this.requireFinancialTerms){
   try{const terms=standardFareTerms(before,paymentMethod);if(fareCents!==undefined&&fareCents!==terms.fareCents)return {status:'conflict'};command.input={...command.input,...terms}}catch{return {status:'conflict'}}
  }else if(command?.action==='standard_reserve'&&fareCents!==undefined){
   if(!whole(fareCents)||!['square','cash','cash_app','venmo'].includes(paymentMethod))return {status:'conflict'};
   command.input={...command.input,fareCents,paymentMethod};
  }else if(fareCents!==undefined||paymentMethod!==undefined)return {status:'conflict'};
  let applied;
  if(command){if(bufferOverride){if(!ownerCanOverrideCompletedStandardBuffer||command.action!=='standard_reserve')return {status:'conflict'};command.input.bufferOverride=true;}const result=this.commitDispatch(command,now,{ownerCanOverrideCompletedStandardBuffer,ownerVenueApproved:!!venueApproval,ownerCorrection:reopenCorrection||activeCorrection});applied=result;if(result?.ok!==true)return {status:result?.error==='completed standard buffer approval required'?'buffer_override_required':'conflict'};}
  const revision=row.revision+1;
  if(activeCorrection||closedLabelCorrection||reopenCorrection)this.sql.exec('INSERT INTO standard_owner_amendments VALUES (?,?,?,?,?)',row.id,row.revision,actor.id,now,row.record);
  if(venueApproval)this.venueStore.recordApproval(venueApproval,sponsor.inquiryId);
  if(pending)this.sql.exec('DELETE FROM standard_pending_venue WHERE booking_id=?',row.id);
  if(existingVenue&&nextStatus==='PICKED_UP')this.venueStore.markPickup(row.id,now);
  if(existingVenue&&nextStatus==='COMPLETED')this.venueStore.journal({actor,approval:existingVenue.approval,before,after:{...after,canonical:applied?.booking},completionRevision:revision,serviceStartMs:existingVenue.serviceStartMs,completedAt:now,financialEvidenceClear:noVenueTenderEvidence(this.sql,row.id)});
  this.sql.exec('UPDATE standard_rider_records SET revision=?,record=? WHERE id=?',revision,JSON.stringify(after),row.id);
  if(before.status!==nextStatus&&!activeCorrection&&!closedLabelCorrection&&row.rider_id!=='unassigned')this.notice('standard:'+row.id+':'+revision,row.rider_id,'standard_'+nextStatus.toLowerCase(),now);
  return {status:'updated',revision};
 }
 transitionDriver(actor,{id:bookingId,expectedRevision,commandId,status,window,fareCents,paymentMethod,bufferOverride=false,sponsor,reconcileServiceDate,correctFare=false}={},now=Date.now(),trustedVenue){
  if(!operator(actor)||!id(bookingId)||!id(commandId)||commandId.length>150||!whole(expectedRevision)||!whole(now))return {status:'conflict'};
  if(typeof bufferOverride!=='boolean'||(bufferOverride&&(actor.role!=='owner'||status!=='ACCEPTED')))return {status:'conflict'};
  if(typeof correctFare!=='boolean'||correctFare&&(actor.role!=='owner'||!sponsor||window!==undefined||fareCents!==undefined||paymentMethod!==undefined||bufferOverride||reconcileServiceDate!==undefined))return {status:'conflict'};
  if(sponsor!==undefined&&(!sponsor||typeof sponsor!=='object'||Object.keys(sponsor).sort().join(',')!==['accountId','requesterVerified','reviewedFareCents','sponsorshipConfirmed',...(Object.hasOwn(sponsor,'inquiryId')?['inquiryId']:[]),...(Object.hasOwn(sponsor,'aboveThresholdApproved')?['aboveThresholdApproved']:[])].sort().join(',')||(Object.hasOwn(sponsor,'aboveThresholdApproved')&&sponsor.aboveThresholdApproved!==true)||actor.role!=='owner'||!(['ACCEPTED','REQUESTED'].includes(status)||(status==='COMPLETED'&&reconcileServiceDate!==undefined)||correctFare&&['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED'].includes(status))))return {status:'conflict'};
  if(status==='REQUESTED'&&!sponsor)return {status:'conflict'};
  if(reconcileServiceDate!==undefined&&(actor.role!=='owner'||status!=='COMPLETED'||typeof reconcileServiceDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(reconcileServiceDate)||!sponsor||window!==undefined||fareCents!==undefined||paymentMethod!==undefined||bufferOverride))return {status:'conflict'};
  const payload=JSON.stringify({actor:actor.id,bookingId,expectedRevision,status,fareCents,paymentMethod,...(bufferOverride?{bufferOverride:true}:{}),...(sponsor?{sponsor:canonical(sponsor)}:{}),...(reconcileServiceDate!==undefined?{reconcileServiceDate}:{}),...(correctFare?{correctFare:true}:{})});
  return this.storage.transactionSync(()=>{
   const old=this.sql.exec('SELECT * FROM standard_rider_commands WHERE command_id=?',commandId).toArray()[0];
   if(old)return old.payload===payload?JSON.parse(old.result):{status:'conflict'};
   const row=this.#row(bookingId);if(!row)return {status:'not_found'};
   if(row.revision!==expectedRevision)return {status:'conflict'};
   const result=correctFare?this.#correctVenueFare(row,{actor,status,sponsor,trustedVenue,now,commandId:'standard-driver:'+commandId}):this.#transition(row,status,{commandId:'standard-driver:'+commandId,window,now,fareCents,paymentMethod,ownerCanOverrideCompletedStandardBuffer:actor.role==='owner',bufferOverride,actor,sponsor,trustedVenue,reconcileServiceDate});
   if(result.status==='updated')this.sql.exec('INSERT INTO standard_rider_commands VALUES (?,?,?)',commandId,payload,JSON.stringify(result));
   return result;
  });
 }
 cancelOwned(owner,bookingId,now=Date.now()){
  if(!ownerId(owner)||!id(bookingId)||!whole(now))return {status:'not_found'};
  return this.storage.transactionSync(()=>{
   const row=this.#row(bookingId);
   if(!row||row.rider_id!==owner)return {status:'not_found'};
   const before=JSON.parse(row.record);
   if(before.status==='CANCELLED')return {status:'cancelled'};
   if(!['REQUESTED','ACCEPTED','ENROUTE','ARRIVED'].includes(before.status))return {status:'conflict'};
   // Unique stable command key within the trusted internal dispatch namespace.
   const result=this.#transition(row,'CANCELLED',{commandId:'rider-cancel:'+bookingId,now});
   if(result.status==='updated')this.notice('standard:'+bookingId+':rider-cancel','admin_driver_live','driver_cancel',now);
   return result.status==='updated'?{status:'cancelled'}:{status:'conflict'};
  });
 }
}



