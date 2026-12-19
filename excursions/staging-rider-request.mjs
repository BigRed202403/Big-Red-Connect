import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {POLICY,quote} from './domain.mjs';
import {runningFare} from './lifecycle.mjs';
import {runHostedBalance,hostedBalanceEnabled} from './staging-hosted-balance.mjs';
import {readRiderPayment} from './financial-reconciliation.mjs';
import {runHostedReservation,hostedReservationEnabled} from './staging-hosted-reservation.mjs';
export const PREVIOUS_REQUEST_FIXTURE_ID='brc-rider-request-fixture-v1';
export const REQUEST_FIXTURE_ID='brc-rider-request-fixture-v2';
const RIDER='brc-owner-sandbox-rider-v1';
const enabled=e=>e?.EXCURSION_ENVIRONMENT==='staging'&&e.EXCURSION_ADMIN_ENABLED==='true'&&e.EXCURSION_RIDER_ENABLED==='false'&&e.EXCURSION_RIDER_FIXTURE_ENABLED==='true';
const authorized=a=>a?.role==='rider'&&a.id===RIDER;
const valid=d=>d&&Object.keys(d).length===4&&d.acknowledged===true&&d.policyVersion===POLICY.version&&Number.isSafeInteger(d.durationMinutes)&&d.durationMinutes>=60&&d.durationMinutes<=480&&d.durationMinutes%15===0&&Number.isSafeInteger(d.passengers)&&d.passengers>=1&&d.passengers<=4;
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export async function submitFixtureRequest(request,actor,env){
 if(!enabled(env)||!authorized(actor))return json({error:'unauthorized'},401);
 if(request.headers.get('Origin')!==env.EXCURSION_STAGING_ORIGIN)return json({error:'forbidden'},403);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return json({error:'JSON required'},415);
 const reader=request.body?.getReader();if(!reader)return json({error:'invalid input'},400);
 let d;
 try{const decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>512){await reader.cancel();return json({error:'invalid input'},400)}raw+=decoder.decode(value,{stream:true})}d=JSON.parse(raw+decoder.decode());if(!valid(d))return json({error:'invalid input'},400)}catch{return json({error:'invalid input'},400)}finally{reader.releaseLock()}
 try{const r=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).submitFixtureRequest(d,actor);return json({status:await r.status,bookingStatus:await r.bookingStatus,durationMinutes:await r.durationMinutes,passengers:await r.passengers,paymentCreated:false},(await r.status)==='conflict'?409:200)}catch{return json({error:'unavailable'},503)}
}
// Explicitly authorized second fixture. Preserve the first booking and its
// original expiry. Never switch away from a live or financially unresolved
// previous request; no caller-selected ID or retry loop.
function currentFixtureId(coordinator,now){
 const rider={role:'rider',id:RIDER};
 if(coordinator.readOwnedContext(REQUEST_FIXTURE_ID,rider))return REQUEST_FIXTURE_ID;
 const old=coordinator.readOwnedContext(PREVIOUS_REQUEST_FIXTURE_ID,rider)?.booking;
 if(!old)return REQUEST_FIXTURE_ID;
 const safe=old.paidCents===0&&Number.isSafeInteger(old.holdExpiresMs)&&now>=old.holdExpiresMs&&['awaiting_payment','expired'].includes(old.status)&&!coordinator.hostedCheckout.get(PREVIOUS_REQUEST_FIXTURE_ID)&&!coordinator.paymentAttempts.get(PREVIOUS_REQUEST_FIXTURE_ID)&&!coordinator.paymentIntents.get(PREVIOUS_REQUEST_FIXTURE_ID,'reservation')&&!coordinator.paymentIntents.get(PREVIOUS_REQUEST_FIXTURE_ID,'balance')&&!coordinator.hostedBalance.get(PREVIOUS_REQUEST_FIXTURE_ID);
 return safe?REQUEST_FIXTURE_ID:PREVIOUS_REQUEST_FIXTURE_ID;
}
// Only one active synthetic request, no caller-selected itinerary or pricing.
export function runFixtureRequest({env,ctx,coordinator,draft,actor,now=Date.now()}){
 if(!enabled(env)||!authorized(actor)||!valid(draft)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString()||!Number.isSafeInteger(now))throw Error('Unavailable');
 const id=currentFixtureId(coordinator,now),read=()=>coordinator.readOwnedContext(id,actor)?.booking;
 const view=(status,b)=>({status,bookingStatus:b.status,durationMinutes:b.durationMinutes,passengers:b.passengers});
 const prior=read();if(prior)return view(prior.durationMinutes===draft.durationMinutes&&prior.passengers===draft.passengers?'existing':'conflict',prior);
 const r=coordinator.executeForRider({id,commandId:id+'-request',action:'request',expectedRevision:0,input:{pickupMs:now+86400000,durationMinutes:draft.durationMinutes,passengers:draft.passengers,itinerary:{type:'private',pickup:'Synthetic pickup',dropoff:'Synthetic dropoff',description:'Authenticated Sandbox request'}}},actor,now);
 if(!r.ok)throw Error('Unavailable');const booking=read();if(!booking)throw Error('Unavailable');return view('requested',booking);
}

// Only the confirmed, owned reservation projects a scheduled fare estimate.
 // This is not a final balance or a new charge; actual elapsed time sets the final fare.
function confirmedSummary(b){
 if(b?.status!=='confirmed'||b.policyVersion!==POLICY.version||b.paidCents!==POLICY.reservationCents)return null;
 const estimate=quote({elapsedMs:b.durationMinutes*60000,minimum:b.minimum,pickupFeeCents:b.pickupFeeCents,paidCents:b.paidCents});
 return {pickupMs:b.pickupMs,durationMinutes:b.durationMinutes,passengers:b.passengers,estimatedTotalCents:estimate.totalCents,estimatedRemainingCents:estimate.balanceCents};
}
// Explicitly separate simulation gate; only the confirmed v2 Sandbox booking
// may use a deterministic clock. No request supplies an ID, timestamps, or fare.
export const fixtureTripEnabled=env=>enabled(env)&&env.EXCURSION_RIDER_RESERVATION_ENABLED==='true'&&env.EXCURSION_RIDER_TRIP_SIMULATION_ENABLED==='true';
const tripActions=['arrive','start','advance','finish'];
function readTripClock(coordinator,id){
 if(!coordinator.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='staging_fixture_trip_clock'").toArray().length)return null;
 return coordinator.sql.exec('SELECT arrival_ms,clock_ms FROM staging_fixture_trip_clock WHERE booking_id=?',id).toArray()[0]??null;
}
function tripSnapshot(env,coordinator,b,now){
 if(!fixtureTripEnabled(env)||b?.id!==REQUEST_FIXTURE_ID)return null;
 const clock=readTripClock(coordinator,b.id),ledger=coordinator.hostedCheckout.get(b.id);
 const verified=ledger?.state==='verified'&&b.reservationChannel==='hosted_checkout'&&b.paidCents>=POLICY.reservationCents;
 const otherLive=coordinator.sql.exec("SELECT id FROM reservations WHERE id<>? AND (state IN ('confirmed','active') OR (state='hold' AND expires_ms>?) OR (state='buffer' AND end_ms>?)) LIMIT 1",b.id,now,now).toArray().length>0;
 const allowed=[];
 if(verified&&!otherLive){
  if(b.status==='confirmed')allowed.push(clock?'start':'arrive');
  if(b.status==='active'&&clock){if(clock.clock_ms<b.startMs+b.durationMinutes*60000)allowed.push('advance');allowed.push('finish')}
 }
 const fare=b.status==='active'&&clock?runningFare(b,clock.clock_ms):b.finalFare??null;
 return {simulation:true,arrivalMs:clock?.arrival_ms??null,clockMs:clock?.clock_ms??null,startMs:b.startMs??null,endMs:b.endMs??null,elapsedMinutes:clock&&Number.isSafeInteger(b.startMs)?Math.floor(((b.endMs??clock.clock_ms)-b.startMs)/60000):null,fareCents:fare?.totalCents??null,balanceCents:fare?.balanceCents??null,billableMinutes:fare?.billableMinutes??null,allowed,blocked:otherLive};
}
export function runFixtureTrip({env,ctx,coordinator,actor,action,now=Date.now()}){
 if(!fixtureTripEnabled(env)||actor?.role!=='owner'||actor.id!==env.EXCURSION_OWNER_EMAIL?.toLowerCase()||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString()||!tripActions.includes(action)||!Number.isSafeInteger(now))throw Error('Unavailable');
 const id=REQUEST_FIXTURE_ID,read=()=>coordinator.readOwnedContext(id,{role:'rider',id:RIDER})?.booking;
 const response=status=>({tripAction:status,...readFixtureRequest({env,ctx,coordinator,actor,now})});
 const b=read(),state=tripSnapshot(env,coordinator,b,now);
 if(!state?.allowed.includes(action))return response('review_required');
 if(action==='arrive'){
  coordinator.storage.transactionSync(()=>{
   coordinator.sql.exec('CREATE TABLE IF NOT EXISTS staging_fixture_trip_clock (booking_id TEXT PRIMARY KEY, arrival_ms INTEGER NOT NULL, clock_ms INTEGER NOT NULL)');
   coordinator.sql.exec('INSERT OR IGNORE INTO staging_fixture_trip_clock VALUES (?,?,?)',id,b.pickupMs,b.pickupMs);
  });
  return response('arrived');
 }
 const clock=readTripClock(coordinator,id);
 if(action==='advance'){
  // A retry cannot add a second interval: the clock targets the same fixed end.
  coordinator.storage.transactionSync(()=>coordinator.sql.exec('UPDATE staging_fixture_trip_clock SET clock_ms=? WHERE booking_id=?',b.startMs+b.durationMinutes*60000,id));
  return response('advanced');
 }
 const row=coordinator.sql.exec('SELECT revision FROM booking_state WHERE id=?',id).toArray()[0];
 const result=coordinator.execute({id,action,commandId:id+'-trip-'+action,expectedRevision:row.revision,input:action==='start'?{driverPresentMs:clock.arrival_ms}:{}},clock.clock_ms);
 return response(result.ok?action==='start'?'started':'finished':'review_required');
}
export async function handleFixtureTrip(request,env,ctx,authenticateOwner,isEmptyPost){
 const u=new URL(request.url),action=tripActions.find(a=>u.pathname==='/secure-admin/excursion-trip-'+a);
 if(!fixtureTripEnabled(env)||!action||u.origin!==env.EXCURSION_STAGING_ORIGIN||u.protocol!=='https:'||u.search)return json({error:'not found'},404);
 const actor=await authenticateOwner(request);if(actor?.role!=='owner')return json({error:'forbidden'},403);
 if(request.method!=='POST')return json({error:'method not allowed'},405);
 if(request.headers.get('Origin')!==u.origin)return json({error:'forbidden'},403);
 if(!await isEmptyPost(request))return json({error:'unexpected body'},400);
 try{return json(await env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY)).runFixtureTrip(action,actor),200)}catch{return json({error:'unavailable'},503)}
}
// Fixed v2 rider only; no caller-supplied amount, provider identifiers or clock.
export const riderBalanceEnabled=env=>fixtureTripEnabled(env)&&hostedBalanceEnabled(env)&&env.EXCURSION_RIDER_BALANCE_ENABLED==='true';
function balanceSnapshot(env,coordinator,b){
 if(!riderBalanceEnabled(env)||b?.id!==REQUEST_FIXTURE_ID||!['awaiting_balance','completed'].includes(b.status)||b.reservationChannel!=='hosted_checkout'||coordinator.hostedCheckout.get(b.id)?.state!=='verified'||!readTripClock(coordinator,b.id))return null;
 const f=b.finalFare;if(!Number.isSafeInteger(f?.totalCents)||!Number.isSafeInteger(f.balanceCents)||!Number.isSafeInteger(b.paidCents)||f.balanceCents<0||f.totalCents-b.paidCents!==f.balanceCents)return null;
 const row=coordinator.hostedBalance.get(b.id),allowed=[];
 if(b.status==='awaiting_balance'&&f.balanceCents>0&&b.paymentMethod==='square'&&!coordinator.paymentIntents.get(b.id,'balance')){
  if(!row||(!row.closeState&&['prepared','created'].includes(row.state)))allowed.push('create');
  if(row?.state==='submitted'&&!row.closeState)allowed.push('recover');
  if(['created','verified'].includes(row?.state))allowed.push('reconcile');
 }
 const receipt=b.status==='completed'?readRiderPayment(coordinator.sql,b.id):null;
 return {totalCents:f.totalCents,receivedCents:b.paidCents,balanceDueCents:f.balanceCents,receiptAvailable:receipt?.receiptAvailable===true,allowed};
}
export function readFixtureRequest({env,ctx,coordinator,actor,now=Date.now()}){
 if(!enabled(env)||actor?.role!=='owner'||!env.EXCURSION_OWNER_EMAIL||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase()||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString())throw Error('Unavailable');
 const b=coordinator.readOwnedContext(currentFixtureId(coordinator,now),{role:'rider',id:RIDER})?.booking;
 if(!b)return {status:'not_submitted'};
 return {status:'recorded',bookingStatus:b.status,durationMinutes:b.durationMinutes,passengers:b.passengers,pickupMs:b.pickupMs,paidCents:b.paidCents,holdExpiresMs:b.status==='awaiting_payment'||b.status==='expired'?b.holdExpiresMs??null:null,driverApproved:b.driverApproved===true,summary:confirmedSummary(b),trip:tripSnapshot(env,coordinator,b,now),balance:balanceSnapshot(env,coordinator,b)};
}
export async function handleFixtureReview(request,env,ctx,authenticateOwner){
 const u=new URL(request.url);
 if(!enabled(env)||u.origin!==env.EXCURSION_STAGING_ORIGIN||u.protocol!=='https:')return json({error:'not found'},404);
 const actor=await authenticateOwner(request);
 if(actor?.role!=='owner')return json({error:'forbidden'},403);
 if(request.method!=='GET')return json({error:'method not allowed'},405);
 try{return json(await env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY)).readFixtureRequest(actor),200)}catch{return json({error:'unavailable'},503)}
}

export function approveFixtureRequest({env,ctx,coordinator,actor,now=Date.now()}){
 const args={env,ctx,coordinator,actor,now},before=readFixtureRequest(args);
 if(before.bookingStatus==='awaiting_payment')return {...before,approval:now<before.holdExpiresMs?'existing':'hold_expired'};
 if(before.bookingStatus!=='requested'||!Number.isSafeInteger(now)||now>=before.pickupMs)return {...before,approval:'review_required'};
 const id=currentFixtureId(coordinator,now),row=coordinator.sql.exec('SELECT revision FROM booking_state WHERE id=?',id).toArray()[0];
 const result=coordinator.execute({id,action:'approve',commandId:id+'-approve',expectedRevision:row.revision,input:{repositionMinutes:15,bufferMinutes:15}},now);
 return {...readFixtureRequest(args),approval:result.ok?'approved':'review_required'};
}
export async function handleFixtureApproval(request,env,ctx,authenticateOwner,isEmptyPost){
 const u=new URL(request.url);
 if(!enabled(env)||u.origin!==env.EXCURSION_STAGING_ORIGIN||u.protocol!=='https:'||u.search)return json({error:'not found'},404);
 const actor=await authenticateOwner(request);
 if(actor?.role!=='owner')return json({error:'forbidden'},403);
 if(request.method!=='POST')return json({error:'method not allowed'},405);
 if(request.headers.get('Origin')!==u.origin)return json({error:'forbidden'},403);
 if(!await isEmptyPost(request))return json({error:'unexpected body'},400);
 try{return json(await env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY)).approveFixtureRequest(actor),200)}catch{return json({error:'unavailable'},503)}
}
export async function handleFixtureDriverPage(request,env,authenticateOwner){
 const u=new URL(request.url);
 if(!enabled(env)||u.origin!==env.EXCURSION_STAGING_ORIGIN||u.protocol!=='https:')return json({error:'not found'},404);
 if((await authenticateOwner(request))?.role!=='owner')return json({error:'forbidden'},403);
 if(request.method!=='GET')return json({error:'method not allowed'},405);
 const nonce=crypto.randomUUID(),tripEnabled=fixtureTripEnabled(env);
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Excursion driver review</title><style nonce="${nonce}">*{box-sizing:border-box}body{background:#111;color:#eee;font:16px/1.5 system-ui;margin:0}main{max-width:38rem;margin:auto;padding:20px}section{border:1px solid #444;border-radius:10px;padding:16px}button{width:100%;padding:14px;margin:8px 0;border:1px solid #555;border-radius:8px;background:#262626;color:white;font:inherit;font-weight:600}#approve{background:#b51e25}button:disabled{opacity:.45}dt{color:#bbb}dd{margin:0 0 12px;font-weight:600}small{color:#bbb}</style></head><body><main><small>BIG RED CONNECT · OWNER-ONLY SANDBOX</small><h1>Excursion request review</h1><p>One synthetic request. Approval checks the staging schedule and creates a payment hold, not a charge. Test travel and buffer: 15 minutes each.</p><p id="status" role="status" aria-live="polite">Loading…</p><section id="details" hidden><dl><dt>Booking status</dt><dd id="booking"></dd><dt>Pickup (Central time)</dt><dd id="pickup"></dd><dt>Duration</dt><dd id="duration"></dd><dt>Passengers</dt><dd id="passengers"></dd><dt>Payment received</dt><dd id="paid"></dd><dt id="hold-label">Hold expires (Central time)</dt><dd id="hold"></dd><dt class="estimate" hidden>Estimated total</dt><dd id="estimated-total" class="estimate" hidden></dd><dt class="estimate" hidden>Estimated remaining balance</dt><dd id="estimated-remaining" class="estimate" hidden></dd></dl><button id="approve" disabled>Approve test request</button></section>${tripEnabled?'<section id="trip-panel" hidden><h2>Sandbox trip simulation</h2><p>Simulated clock only. No real trip or payment. Each action is explicit.</p><dl><dt>Simulated arrival (Central)</dt><dd id="trip-arrival"></dd><dt>Simulated clock (Central)</dt><dd id="trip-clock"></dd><dt>Billing elapsed</dt><dd id="trip-elapsed"></dd><dt>Billable minutes</dt><dd id="trip-billable"></dd><dt>Current or final fare</dt><dd id="trip-fare"></dd><dt>Remaining balance</dt><dd id="trip-balance"></dd></dl><button id="trip-arrive" disabled>Simulate scheduled arrival</button><button id="trip-start" disabled>Start test excursion</button><button id="trip-advance" disabled>Advance to planned end</button><button id="trip-finish" disabled>Finish test excursion</button><p id="trip-message" role="status"></p></section>':''}<button id="refresh">Refresh request</button></main><script nonce="${nonce}">const el=id=>document.getElementById(id),approve=el('approve'),refresh=el('refresh');let busy=false;const tripEnabled=${JSON.stringify(tripEnabled)},tripActions=['arrive','start','advance','finish'];let tripAllowed=[];function tripControls(){if(tripEnabled)for(const a of tripActions)el('trip-'+a).disabled=busy||!tripAllowed.includes(a)}const date=n=>Number.isSafeInteger(n)?new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',dateStyle:'medium',timeStyle:'short'}).format(n):'Not established';async function run(action){if(busy)return;busy=true;approve.disabled=true;refresh.disabled=true;tripControls();let allowed=false;try{const tripAction=tripActions.includes(action);const r=await fetch(tripAction?'/secure-admin/excursion-trip-'+action:'/secure-admin/excursion-request-'+(action?'approve':'review'),{method:action?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error'});if(!r.ok)throw Error();const d=await r.json();el('details').hidden=d.status!=='recorded';if(d.status!=='recorded'){el('status').textContent='No test request recorded.';return}for(const [id,v] of [['booking',({awaiting_balance:'Awaiting balance payment',awaiting_payment:'Awaiting reservation payment',completed:'Completed — paid in full',active:'In progress'})[d.bookingStatus]??d.bookingStatus],['pickup',date(d.pickupMs)],['duration',d.durationMinutes+' minutes'],['passengers',d.passengers],['paid',Number.isSafeInteger(d.paidCents)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(d.paidCents/100):'Unavailable'],['hold',date(d.holdExpiresMs)]])el(id).textContent=v;const confirmed=d.bookingStatus==='confirmed';el('hold-label').hidden=d.holdExpiresMs===null;el('hold').hidden=d.holdExpiresMs===null;const summary=confirmed?d.summary:null;for(const node of document.querySelectorAll('.estimate'))node.hidden=!summary;const money=n=>Number.isSafeInteger(n)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100):'Unavailable';el('estimated-total').textContent=summary?money(summary.estimatedTotalCents):'';el('estimated-remaining').textContent=summary?money(summary.estimatedRemainingCents):'';if(tripEnabled){const t=d.trip;el('trip-panel').hidden=!t;tripAllowed=t?.allowed??[];if(t){for(const [id,v] of [['trip-arrival',date(t.arrivalMs)],['trip-clock',date(t.clockMs)],['trip-elapsed',Number.isSafeInteger(t.elapsedMinutes)?t.elapsedMinutes+' minutes':'Not started'],['trip-billable',t.billableMinutes??'Not started'],['trip-fare',money(t.fareCents)],['trip-balance',money(t.balanceCents)]])el(id).textContent=v;el('trip-message').textContent=t.blocked?'Another staging reservation is active; simulation blocked.':d.tripAction==='review_required'?'Action blocked. Refresh status.':d.bookingStatus==='completed'?(d.balance?.receiptAvailable?'Trip completed and paid in full. Receipt available.':'Trip completed. Verify receipt status.'):d.bookingStatus==='awaiting_balance'?'Trip finished — final balance due.':d.bookingStatus==='active'?'Simulated billing active.':t.arrivalMs!==null?'Simulated arrival recorded.':'Ready to simulate scheduled arrival.'}}allowed=d.bookingStatus==='requested'&&Number.isSafeInteger(d.pickupMs)&&Date.now()<d.pickupMs;el('status').textContent=d.approval==='review_required'?'Approval blocked. Review scheduling or request eligibility.':d.approval==='hold_expired'?'Payment hold expired.':d.bookingStatus==='awaiting_payment'?(Date.now()>=d.holdExpiresMs?'Payment hold expired.':'Approved — awaiting reservation payment. No charge initiated.'):confirmed?'Confirmed — reservation payment verified. Estimated balance is not final.':d.bookingStatus==='completed'?'Completed — final payment verified.':'Request retrieved.'}catch{el('details').hidden=true;if(tripEnabled){el('trip-panel').hidden=true;tripAllowed=[]}el('status').textContent='Unable to verify request. Refresh to retry.'}finally{busy=false;approve.disabled=!allowed;refresh.disabled=false;tripControls()}}approve.addEventListener('click',()=>{if(confirm('Approve this synthetic request and establish a payment hold? No payment will be initiated.'))run(true)});refresh.addEventListener('click',()=>run(false));if(tripEnabled)for(const a of tripActions)el('trip-'+a).addEventListener('click',()=>{if(confirm('Perform this Sandbox simulation action? No payment will be initiated.'))run(a)});run(false);</script></body></html>`;
 return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`}});
}

// Fixed rider-owned reservation only; both independently authenticated actors
// are required at the Worker boundary and checked again at the canonical DO.
export const riderReservationEnabled=env=>enabled(env)&&hostedReservationEnabled(env)&&env.EXCURSION_RIDER_RESERVATION_ENABLED==='true';
const sandboxUrl=value=>{try{const u=new URL(value);return u.origin==='https://sandbox.square.link'&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/u\/[a-zA-Z0-9_-]+$/.test(u.pathname)?u.href:null}catch{return null}};
export async function runFixtureReservation({env,ctx,coordinator,owner,rider,action,now=Date.now,square,balanceSquare}){
 if(!riderReservationEnabled(env)||!authorized(rider)||owner?.role!=='owner'||owner.id!==env.EXCURSION_OWNER_EMAIL?.toLowerCase()||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString()||!['status','create','recover','reconcile','balance-create','balance-recover','balance-reconcile'].includes(action))throw Error('Unavailable');
 const balanceAction=action.startsWith('balance-')?action.slice(8):null;
 if(balanceAction&&!riderBalanceEnabled(env))throw Error('Unavailable');
 const id=currentFixtureId(coordinator,now());
 const view=()=>{
  const b=coordinator.readOwnedContext(id,rider)?.booking;
  if(!b)return {bookingStatus:'not_submitted',allowed:[]};
  const row=coordinator.hostedCheckout.get(id);
  const live=b.status==='awaiting_payment'&&b.driverApproved===true&&b.paidCents===0&&Number.isSafeInteger(b.holdExpiresMs)&&now()<b.holdExpiresMs;
  const allowed=[];
  if(live&&!row?.closeState&&(!row||['prepared','created'].includes(row.state)))allowed.push('create');
  if(live&&row?.state==='submitted'&&!row.closeState)allowed.push('recover');
  if(row&&['created','verified'].includes(row.state))allowed.push('reconcile');
  return {bookingStatus:b.status==='awaiting_payment'&&!live?'hold_expired':b.status,holdExpiresMs:b.status==='awaiting_payment'||b.status==='expired'?b.holdExpiresMs??null:null,paidCents:b.paidCents,reservationCents:POLICY.reservationCents,summary:confirmedSummary(b),trip:(()=>{const t=tripSnapshot(env,coordinator,b,now());if(!t)return null;const {allowed,blocked,...view}=t;return view})(),balance:balanceSnapshot(env,coordinator,b),allowed};
 };
 const before=view();
 if(action==='status')return {status:'ready',...before};
 if(balanceAction){
  if(id!==REQUEST_FIXTURE_ID||!before.balance?.allowed.includes(balanceAction))return {status:'review_required',...before};
  const result=await runHostedBalance({env,ctx,coordinator,actor:owner,bookingId:id,action:balanceAction,now,square:balanceSquare});
  const after=view();
  if(result.status==='created'){
   const url=sandboxUrl(result.url);
   return url&&after.balance?.allowed.includes('create')?{status:'created',url,...after}:{status:'review_required',...after};
  }
  return {status:result.status,...after};
 }
 if(!before.allowed.includes(action))return {status:'review_required',...before};
 const result=await runHostedReservation({env,ctx,coordinator,actor:owner,bookingId:id,action,now,square});
 const after=view();
 if(result.status==='created'){
  const url=sandboxUrl(result.url);
  return url&&after.allowed.includes('create')?{status:'created',url,...after}:{status:'review_required',...after};
 }
 return {status:result.status,...after};
}
