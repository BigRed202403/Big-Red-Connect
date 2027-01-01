import {centralServiceDate,venueWeek} from './venue-billing.mjs';
import {normalizeRiderPhone} from './verified-phone-login.mjs';
// Restricted service-binding compatibility for existing Work Dispatch reads.
// No public route, no historical profile or rider identity lookup, no writes.
const BASE='https://bigred-bookings.bigredtransportation.workers.dev';
const terminal=new Set(['COMPLETED','CANCELLED','DECLINED']);
const active=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP']);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(v);
const str=(v,max=400)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
const point=p=>str(p?.address)?{address:p.address}:null;
function project(row,{forConflict=false,allowHistorical=false}={}){
 const b=row?.booking;
 if(!id(b?.id)||!(active.has(b.status)||allowHistorical&&terminal.has(b.status))||!Number.isSafeInteger(row.revision)||row.revision<1)throw Error('Invalid active record');
 const pickup=point(b.pickup),dropoff=point(b.dropoff),stops=Array.isArray(b.stops)?b.stops.map(point):[];
 if(!pickup||!dropoff||stops.some(s=>!s))throw Error('Unverified itinerary');
 let scheduledFor=b.scheduledFor??null;
 const minutes=b.metrics?.minutes;
 if(forConflict){
  if(b.type!=='RESERVATION'||!Number.isFinite(Date.parse(scheduledFor))||!Number.isFinite(minutes)||minutes<=0||!['pickup','dropoff'].includes(b.metadata?.planBy)||!['REQUESTED','ACCEPTED'].includes(b.status))throw Error('Manual dispatch review required');
  if(b.metadata.planBy==='dropoff')scheduledFor=new Date(Date.parse(scheduledFor)-minutes*60000).toISOString();
 }
 return {id:b.id,revision:row.revision,type:b.type,status:b.status,scheduledFor,pickup,dropoff,stops,
  rider:{name:typeof b.rider?.name==='string'?b.rider.name:'',phone:typeof b.rider?.phone==='string'?b.rider.phone:'',partySize:b.rider?.partySize??null},
  metrics:{miles:b.metrics?.miles??null,minutes:minutes??null},pricing:{estimate:b.pricing?.estimate??null},
  ...(!forConflict&&b.venueBilling?{venueBilling:b.venueBilling}:{}),
  ...(!forConflict&&b.venuePending?{venuePending:b.venuePending}:{}),
  metadata:{estimateMinutes:minutes??null,planBy:forConflict?'pickup':b.metadata?.planBy??null,notes:typeof b.metadata?.notes==='string'?b.metadata.notes:'',luggageCount:b.metadata?.luggageCount??null,...(!forConflict&&typeof b.metadata?.passengerPhone==='string'?{passengerPhone:b.metadata.passengerPhone}:{})}};
}
const lookupStatuses=new Set(['requested','accepted','enroute','arrived','picked_up','completed','cancelled','declined','awaiting_payment','confirmed','active','awaiting_balance','expired']);
const dayStamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(Date.parse(v+'T00:00:00Z')).toISOString().slice(0,10)===v;
export function normalizeDispatchLookup(q){
 if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).some(k=>!['name','phone','date','status','limit'].includes(k)))return null;
 const name=q.name===undefined?null:typeof q.name==='string'&&q.name.trim()===q.name&&q.name.length>=2&&q.name.length<=100?q.name.toLowerCase():null;
 const phone=q.phone===undefined?null:normalizeRiderPhone(q.phone),date=q.date===undefined?null:dayStamp(q.date)?q.date:null,status=q.status===undefined?null:typeof q.status==='string'&&lookupStatuses.has(q.status.toLowerCase())?q.status.toLowerCase():null;
 const limit=q.limit===undefined?12:q.limit;
 if(q.name!==undefined&&!name||q.phone!==undefined&&!phone||q.date!==undefined&&!date||q.status!==undefined&&!status||!Number.isSafeInteger(limit)||limit<1||limit>20||!(name||phone||date))return null;
 return {name,phone,date,status,limit};
}
const rows=(sql,q,...args)=>sql.exec(q,...args).toArray();
// Narrow, owner-authorized lookup into existing private stores. Inputs are
// bound SQL parameters and outputs are only enough to disambiguate a ride.
export function lookupCanonicalBookings(sql,query,verifiedRiderId=null){
 const q=normalizeDispatchLookup(query);if(!q)return null;
 if(verifiedRiderId!==null&&(!q.phone||typeof verifiedRiderId!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(verifiedRiderId)))return null;
 const standardWhere=[],standardParams=[],excWhere=["COALESCE(json_extract(b.record,'$.kind'),'excursion')<>'standard'"],excParams=[];
 if(q.name){standardWhere.push("instr(lower(COALESCE(json_extract(s.record,'$.rider.name'),'')),?)>0");standardParams.push(q.name);excWhere.push("(instr(lower(COALESCE(c.name,'')),?)>0 OR o.rider_id=?)");excParams.push(q.name,verifiedRiderId)}
 if(q.phone){const ten=q.phone.slice(2),forms=[ten,'1'+ten,q.phone];standardWhere.push("(json_extract(s.record,'$.rider.phone') IN (?,?,?) OR json_extract(s.record,'$.metadata.passengerPhone') IN (?,?,?) OR s.rider_id=?)");standardParams.push(...forms,...forms,verifiedRiderId);excWhere.push("(c.phone IN (?,?,?) OR o.rider_id=?)");excParams.push(...forms,verifiedRiderId)}
 if(q.status){standardWhere.push("lower(json_extract(s.record,'$.status'))=?");standardParams.push(q.status);excWhere.push("lower(json_extract(b.record,'$.status'))=?");excParams.push(q.status)}
 if(q.date){const midnight=Date.parse(q.date+'T00:00:00Z'),lo=midnight+5*3600000,hi=midnight+30*3600000;standardWhere.push("COALESCE(json_extract(s.record,'$.scheduledFor'),json_extract(s.record,'$.createdAt'))>=? AND COALESCE(json_extract(s.record,'$.scheduledFor'),json_extract(s.record,'$.createdAt'))<?");standardParams.push(new Date(lo).toISOString(),new Date(hi).toISOString());excWhere.push("json_extract(b.record,'$.pickupMs')>=? AND json_extract(b.record,'$.pickupMs')<?");excParams.push(lo,hi)}
 const ss=rows(sql,"SELECT s.revision,s.record,json_extract(v.approval,'$.accountId') AS venue FROM standard_rider_records s LEFT JOIN venue_payer_approvals v ON v.booking_id=s.id WHERE "+standardWhere.join(' AND ')+" ORDER BY COALESCE(json_extract(s.record,'$.scheduledFor'),json_extract(s.record,'$.createdAt')) DESC,s.id LIMIT 101",...standardParams);
 const ee=rows(sql,"SELECT b.revision,b.record,c.name AS contact_name FROM booking_state b LEFT JOIN excursion_owner_contact c ON c.booking_id=b.id LEFT JOIN booking_rider_owners o ON o.booking_id=b.id WHERE "+excWhere.join(' AND ')+" ORDER BY json_extract(b.record,'$.pickupMs') DESC,b.id LIMIT 101",...excParams);
 const records=[...ss.map(row=>{const b=JSON.parse(row.record),ms=Date.parse(b.scheduledFor??b.createdAt);return {id:b.id,revision:row.revision,type:b.type,status:b.status,ms,scheduledFor:b.scheduledFor??null,recordedAt:b.createdAt??null,customerName:b.rider?.name??'',passengers:b.rider?.partySize??null,pickup:b.pickup?.address??null,dropoff:b.dropoff?.address??null,...(row.venue?{venueAccountId:row.venue}:{})}}),...ee.map(row=>{const b=JSON.parse(row.record);return {id:b.id,revision:row.revision,type:'EXCURSION',status:b.status,ms:b.pickupMs,scheduledFor:Number.isSafeInteger(b.pickupMs)?new Date(b.pickupMs).toISOString():null,customerName:row.contact_name??'',passengers:b.passengers??null,pickup:b.itinerary?.pickup??null,dropoff:b.itinerary?.dropoff??null}})];
 const exact=records.filter(v=>Number.isSafeInteger(v.ms)&&(!q.date||centralServiceDate(v.ms)===q.date)).sort((a,b)=>b.ms-a.ms||a.id.localeCompare(b.id));
 return {status:'ok',matches:exact.slice(0,q.limit).map(({ms,...v})=>({...v,serviceDate:centralServiceDate(ms)})),more:ss.length===101||ee.length===101||exact.length>q.limit,nameOnlyExcursionsLimited:!!q.name&&!q.phone,phoneIdentityVerified:!!verifiedRiderId};
}
export function normalizeVenueStatusQuery(q){
 if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).some(k=>!['query','periodStart','provider'].includes(k))||typeof q.query!=='string'||q.query.trim()!==q.query||q.query.length<2||q.query.length>100)return null;
 if(q.periodStart!==undefined&&(!dayStamp(q.periodStart)||venueWeek(q.periodStart).start!==q.periodStart))return null;
 if(q.provider!==undefined&&q.provider!=='verify')return null;
 return {query:q.query.toLowerCase(),periodStart:q.periodStart??null,...(q.provider?{provider:q.provider}:{})};
}
export function venueBalancePreview(sql,a,periodStart){
 const totals=rows(sql,"SELECT state,COUNT(*) AS rideCount,COALESCE(SUM(json_extract(record,'$.fareCents')),0) AS totalCents FROM venue_receivables WHERE account_id=? AND period_start=? GROUP BY state",a.id,periodStart);
 const exists=rows(sql,"SELECT name FROM sqlite_master WHERE type='table' AND name='venue_invoice_outbox'").length>0;
 const out=exists?rows(sql,"SELECT state,record FROM venue_invoice_outbox WHERE account_id=? AND period_start=?",a.id,periodStart)[0]:null;
 const batch=out?JSON.parse(out.record):null;
 return {periodStart,totals:totals.map(({state,rideCount,totalCents})=>({state,rideCount,totalCents})),providerSync:out?{state:out.state,syncedTotalCents:batch.syncedPlan?.totalCents??null,syncedRideCount:batch.syncedPlan?.lines?.length??null,orderExists:!!batch.orderId,invoiceExists:!!batch.invoiceId,pending:!!batch.pending,customerMatches:batch.customerId===a.customerId}:null};
}
// Internal only: exact account/week provider reference, never serialized by the read host.
export function readVenueProviderBatch(sql,account,periodStart){
 if(!account?.id||!account.customerId||venueWeek(periodStart).start!==periodStart)throw Error('Invalid venue identity');
 if(!rows(sql,"SELECT name FROM sqlite_master WHERE type='table' AND name='venue_invoice_outbox'").length)return null;
 const row=rows(sql,'SELECT record FROM venue_invoice_outbox WHERE account_id=? AND period_start=?',account.id,periodStart)[0];
 return row?JSON.parse(row.record):null;
}
export function createPrivateDispatchReadHost({list,read,readExcursion,slots,excursions,isReady,lookup,venueStatus}={}){
 if([list,read,excursions,isReady].some(f=>typeof f!=='function'))throw Error('Trusted dispatch read services required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==BASE)return json({error:'not found'},404);
  if(req.method!=='GET')return json({error:'Legacy dispatch writes disabled; use secure Command Center'},405);
  try{
   if(u.pathname==='/api/driver/bookings'){
    if(u.searchParams.get('scope')==='lookup'){
     if(typeof lookup!=='function'||[...u.searchParams.keys()].some(k=>!['scope','name','phone','date','status','limit'].includes(k)||u.searchParams.getAll(k).length!==1))return json({error:'invalid lookup'},400);
     const q=Object.fromEntries([...u.searchParams].filter(([k])=>k!=='scope'));if(q.limit!==undefined)q.limit=Number(q.limit);
     if(!normalizeDispatchLookup(q))return json({error:'invalid lookup'},400);
     const result=await lookup(q);return result?.status==='ok'?json(result):json({error:'lookup unavailable'},503);
    }
    if(u.searchParams.get('scope')==='venueStatus'){
     if(typeof venueStatus!=='function'||[...u.searchParams.keys()].some(k=>!['scope','query','periodStart','provider'].includes(k)||u.searchParams.getAll(k).length!==1))return json({error:'invalid venue lookup'},400);
     const q=Object.fromEntries([...u.searchParams].filter(([k])=>k!=='scope'));
     if(!normalizeVenueStatusQuery(q))return json({error:'invalid venue lookup'},400);
     const result=await venueStatus(q);return result?.status==='ok'?json(result):json({error:'venue lookup unavailable'},503);
    }
    const exclude=u.searchParams.get('excludeRequestedBookingId'),view=u.searchParams.get('view');
    if(u.searchParams.get('scope')==='protected'){
     if(typeof slots!=='function'||u.searchParams.size!==1)return json({error:'invalid scope'},400);
     const [protectedSlots,rows]=await Promise.all([slots(),list()]);
     if(!Array.isArray(protectedSlots)||!Array.isArray(rows)||rows.length>=200||protectedSlots.length>200)throw Error('Incomplete inventory');
     // Requested rides remain advisory; every committed ride must have a
     // corresponding canonical interval, including in-flight ASAP rides.
     const byId=new Map(protectedSlots.map(s=>[s.id,s]));
     if(byId.size!==protectedSlots.length)throw Error('Duplicate lock');
     const pending=[],committed=[];
     for(const row of rows){const b=row.booking;if(terminal.has(b?.status))continue;
      if(b?.status==='REQUESTED'){try{pending.push(project(row,{forConflict:true}))}catch{pending.push({...project(row),conflictReviewRequired:true})}}
      else{
       const slot=byId.get(b?.id);if(!slot||slot.kind!=='standard'||slot.state!==(b.status==='ACCEPTED'?'confirmed':'active'))throw Error('Missing dispatch protection');
       if(b.status==='ACCEPTED'){try{committed.push(project(row,{forConflict:true}))}catch{committed.push({...project(row),conflictReviewRequired:true})}}
      }
     }
     return json({protectedSlots,pending,committed});
    }

    if(u.searchParams.get('scope')!=='active'||u.searchParams.getAll('scope').length!==1||
      (exclude!==null&&(!id(exclude)||u.searchParams.getAll('excludeRequestedBookingId').length!==1||view!==null))||
      (view!==null&&(view!=='owner'||u.searchParams.getAll('view').length!==1))||
      u.searchParams.size!==(exclude!==null||view!==null?2:1))return json({error:'invalid scope'},400);
    const [rows,board]=await Promise.all([list(),excursions()]);
    if(!Array.isArray(rows)||!Array.isArray(board?.bookings))throw Error('Dispatch unavailable');
    // The old conflict planner cannot represent excursion windows, an in-flight
    // trip, an unscheduled ride or a truncated list. Never tell it the coast is clear.
    if(board.bookings.length&&view!=='owner')return json({error:'Excursion present; review secure dispatch board'},409);
    const current=rows.filter(r=>!terminal.has(r?.booking?.status));
    if(current.length>=200)return json({error:'Active inventory requires manual review'},409);
    // Display-only active reads can show minimal ASAP/in-flight projections
    // without presenting them as verified windows to the conflict planner.
    if(view==='owner'){
     if(board.bookings.length>=50)return json({error:'Excursion inventory requires manual review'},409);
     return json([...current.map(r=>{try{return project(r,{forConflict:true})}catch{return {...project(r),conflictReviewRequired:true}}}),...board.bookings.map(v=>({...v,type:'EXCURSION',conflictReviewRequired:true}))]);
    }
    // Only the current, requested owner-assisted ASAP ride may be excluded
    // when its acceptance is being checked. Every OTHER ride remains strict.
    if(exclude!==null){
     const matches=current.filter(r=>r?.booking?.id===exclude);
     if(matches.length!==1||matches[0].booking.status!=='REQUESTED'||matches[0].booking.type!=='ASAP'||matches[0].booking.source!=='MANUAL'||matches[0].booking.scheduledFor!==null)return json({error:'Invalid immediate acceptance candidate'},409);
     project(matches[0]);
     return json(current.filter(r=>r.booking.id!==exclude).map(r=>project(r,{forConflict:true})));
    }
    return json(current.map(r=>project(r,{forConflict:true})));
   }
   const prefix='/api/bookings/',bookingId=u.pathname.startsWith(prefix)?u.pathname.slice(prefix.length):'';
   if(!id(bookingId)||u.search)return json({error:'not found'},404);
   const row=await read(bookingId);
   if(!row&&typeof readExcursion==='function'){const view=await readExcursion(bookingId);if(view?.id===bookingId)return json({booking:{...view,type:'EXCURSION'},revision:view.revision});}
   if(!row||row.booking?.id!==bookingId)return json({error:'not found'},404);
   return json({booking:project(row,{allowHistorical:true}),revision:row.revision});
  }catch{return json({error:'Dispatch review required; use secure Command Center'},503)}
 };
}

