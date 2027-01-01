// Named service binding only. Do not mount this host on any public route.
// Deliberately require the current command contract instead of fabricating
// request IDs, revisions, fare consent or rider identity from legacy payloads.
const base='https://bigred-bookings.bigredtransportation.workers.dev';
const keys=(v,names)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
async function bounded(req){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const reader=req.body.getReader(),decode=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4096){await reader.cancel();throw Error()}s+=decode.decode(value,{stream:true})}s+=decode.decode()}finally{reader.releaseLock()}
 return JSON.parse(s);
}
export function createPrivateDispatchWriteHost({origin,isReady,manual,transition,edit,amendExcursion,paymentReview,manualExcursion,timingExcursion,cancellationExcursion}={}){
 if(typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||[isReady,manual,transition,edit].some(f=>typeof f!=='function'))throw Error('Trusted dispatch services required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==base||u.search)return json({error:'not found'},404);
  const prefix='/api/driver/bookings/',bookingId=u.pathname.startsWith(prefix)?u.pathname.slice(prefix.length):'';
  const creating=u.pathname==='/api/admin/bookings/manual'&&req.method==='POST',updating=id(bookingId)&&req.method==='PUT';
  if(!creating&&!updating)return json({error:'not found'},404);
  let b,path,handler,payload;
  try{
   b=await bounded(req);
   if(creating&&b?.action==='excursionManual'){
    if(typeof manualExcursion!=='function'||!keys(b,['action','command'])||!b.command||!['quote','create','recover'].includes(b.command.action))throw Error();
    const fields=b.command.action==='quote'?['action','draft']:b.command.action==='recover'?['action','requestId']:['action','draft','requestId','estimate','consent'];
    if(!keys(b.command,fields))throw Error();
    path='/secure-admin/excursions/manual';handler=manualExcursion;payload=b.command;
   }else if(creating){
    if(b?.action==='quote'&&keys(b,['action','draft'])){}else if(b?.action==='historicalVenueImport'&&keys(b,['action','draft','sourceReference','serviceDate','confirmedCompleted','sponsor'])&&typeof b.sourceReference==='string'&&/^AC[A-Za-z0-9_-]{1,126}$/.test(b.sourceReference)&&b.confirmedCompleted===true){}else if(b?.action==='create'&&keys(b,['action','draft','requestId','estimateCents'])&&id(b.requestId)&&whole(b.estimateCents)){}else throw Error();
    path='/secure-admin/standard-bookings/manual';handler=manual;payload=b;
   }else if(b?.action==='paymentReview'){
    if(typeof paymentReview!=='function'||!keys(b,['action','payment'])||!b.payment||typeof b.payment!=='object'||Array.isArray(b.payment)||Object.hasOwn(b.payment,'bookingId')||!['read','manual','manual_refund','square_inspect','square_refund_verify','alternate_no_transfer','alternate_approve'].includes(b.payment.action))throw Error();
    path='/secure-admin/driver/shared-payment';handler=paymentReview;payload={...b.payment,bookingId};
   }else if(b?.action==='reviewExcursion'){
    const approve=b.reviewAction==='approve',fields=['action','expectedRevision','commandId','reviewAction',...(approve?['reviewed','repositionMinutes']:[])];
    if(typeof amendExcursion!=='function'||!keys(b,fields)||!['approve','decline','renew'].includes(b.reviewAction)||!id(b.commandId)||!whole(b.expectedRevision)||b.expectedRevision<1||(approve&&(b.reviewed!==true||!whole(b.repositionMinutes)||b.repositionMinutes>180)))throw Error();
    path='/secure-admin/excursions/review';handler=amendExcursion;payload={id:bookingId,commandId:b.commandId,expectedRevision:b.expectedRevision,action:b.reviewAction,...(approve?{reviewed:true,repositionMinutes:b.repositionMinutes}:{})};
   }else if(b?.action==='timeExcursion'){
    if(typeof timingExcursion!=='function'||!keys(b,['action','timingAction','expectedRevision','commandId'])||!['arrive','start','finish','no_show'].includes(b.timingAction)||!id(b.commandId)||!whole(b.expectedRevision)||b.expectedRevision<1)throw Error();
    path='/secure-admin/excursions/timing';handler=timingExcursion;payload={id:bookingId,commandId:b.commandId,expectedRevision:b.expectedRevision,action:b.timingAction};
   }else if(b?.action==='cancelExcursion'){
    if(typeof cancellationExcursion!=='function'||!keys(b,['action','expectedRevision','commandId'])||!id(b.commandId)||!whole(b.expectedRevision)||b.expectedRevision<1)throw Error();
    path='/secure-admin/excursions/cancel';handler=cancellationExcursion;payload={id:bookingId,commandId:b.commandId,expectedRevision:b.expectedRevision};
   }else if(b?.action==='amendExcursion'){
    if(typeof amendExcursion!=='function'||!keys(b,['action','expectedRevision','commandId','patch','estimateCents','reviewed'])||!id(b.commandId)||!whole(b.expectedRevision)||b.expectedRevision<1||b.reviewed!==true||!(b.estimateCents===null||whole(b.estimateCents)))throw Error();
    path='/secure-admin/excursions/review';handler=amendExcursion;payload={...b,action:'amend',id:bookingId};
   }else if(b?.action==='edit'){
    if(!(keys(b,['action','expectedRevision','commandId','draft','estimateCents'])||keys(b,['action','expectedRevision','commandId','patch','estimateCents']))||!id(b.commandId)||!whole(b.expectedRevision)||b.expectedRevision<1||!(b.estimateCents===null||whole(b.estimateCents)))throw Error();
    path='/secure-admin/standard-bookings/edit';handler=edit;payload={id:bookingId,expectedRevision:b.expectedRevision,commandId:b.commandId,...(Object.hasOwn(b,'patch')?{patch:b.patch}:{draft:b.draft}),estimateCents:b.estimateCents};
   }else{
    const fields=['action','expectedRevision','commandId','status',...(Object.hasOwn(b??{},'paymentMethod')?['paymentMethod']:[]),...(Object.hasOwn(b??{},'bufferOverride')?['bufferOverride']:[]),...(Object.hasOwn(b??{},'sponsor')?['sponsor']:[]),...(Object.hasOwn(b??{},'reconcileServiceDate')?['reconcileServiceDate']:[]),...(Object.hasOwn(b??{},'correctFare')?['correctFare']:[])];
    if(b?.action!=='transition'||!keys(b,fields)||!id(b.commandId)||!whole(b.expectedRevision)||b.expectedRevision<1||!['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED'].includes(b.status)||(b.status==='REQUESTED'&&(!Object.hasOwn(b,'sponsor')||Object.hasOwn(b,'bufferOverride')||Object.hasOwn(b,'paymentMethod'))))throw Error();
    path='/secure-admin/standard-bookings?id='+encodeURIComponent(bookingId);handler=transition;const {action,...command}=b;payload=command;
   }
  }catch{return json({error:'Explicit secure dispatch command required'},400)}
  try{
   // Caller-supplied identity/auth headers are deliberately discarded.
   // The named Worker entrypoint supplies a server-owned actor to the exact
   // existing secure hosts, which validate payloads and enforce atomic writes.
   return await handler(new Request(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);
  }catch{return json({error:'Dispatch unavailable; use secure Command Center'},503)}
 };
}

