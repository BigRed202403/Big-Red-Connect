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
export function createPrivateDispatchReadHost({list,read,readExcursion,slots,excursions,isReady}={}){
 if([list,read,excursions,isReady].some(f=>typeof f!=='function'))throw Error('Trusted dispatch read services required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==BASE)return json({error:'not found'},404);
  if(req.method!=='GET')return json({error:'Legacy dispatch writes disabled; use secure Command Center'},405);
  try{
   if(u.pathname==='/api/driver/bookings'){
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

