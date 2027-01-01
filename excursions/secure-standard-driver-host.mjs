// Private owner/driver gateway for the existing standard dispatch records.
// Mount behind verified Access. Never accept browser-computed dispatch windows.
import {standardRideWindow} from './bookings-adapter.mjs';
const path='/secure-admin/standard-bookings';
const ID=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const WHOLE=x=>Number.isSafeInteger(x)&&x>=0;
const statuses=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export function createVerifiedStandardWindowResolver({bufferMinutes}={}){
 if(!WHOLE(bufferMinutes)||bufferMinutes>120)throw Error('Configured dispatch buffer required');
 return async({booking,now})=>{
  if(!['RESERVATION','ASAP'].includes(booking?.type)||!WHOLE(now)||!WHOLE(booking.metrics?.minutes)||booking.metrics.minutes<=0||!WHOLE(booking.metadata?.verifiedPositioningMinutes))throw Error('Verified schedule required');
  if(['ENROUTE','ARRIVED','PICKED_UP'].includes(booking.status)){
   // Conservative protection: reserve the full verified itinerary from now.
   return standardRideWindow(booking,{pickupMs:now+booking.metadata.verifiedPositioningMinutes*60000,repositionMinutes:booking.metadata.verifiedPositioningMinutes,bufferMinutes});
  }
  if(booking.type==='ASAP'){if(booking.source!=='MANUAL')throw Error('Immediate ride requires owner-assisted booking');return standardRideWindow(booking,{pickupMs:now+booking.metadata.verifiedPositioningMinutes*60000,repositionMinutes:booking.metadata.verifiedPositioningMinutes,bufferMinutes})}
  const planned=Date.parse(booking.scheduledFor);
  if(!WHOLE(planned)||!['pickup','dropoff'].includes(booking.metadata.planBy))throw Error('Invalid scheduled time');
  const pickupMs=booking.metadata.planBy==='dropoff'?planned-booking.metrics.minutes*60000:planned;
  if(pickupMs<=now)throw Error('Pickup time passed');
  return standardRideWindow(booking,{pickupMs,repositionMinutes:booking.metadata.verifiedPositioningMinutes,bufferMinutes});
 };
}
async function bounded(req){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
 try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>2048){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
 return JSON.parse(s);
}
export function createStandardDriverBookingHost({origin,authenticate,coordinator,resolveWindow,isReady,clock=Date.now,includePushStatus=false}={}){
 if(typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||[authenticate,resolveWindow,isReady,clock].some(f=>typeof f!=='function')||['readDriverStandard','listDriverStandard','transitionDriverStandard'].some(k=>typeof coordinator?.[k]!=='function'))throw Error('Trusted driver dispatch services required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==origin||u.pathname!==path||req.headers.get('Sec-Fetch-Site')==='cross-site'||(req.headers.has('Origin')&&req.headers.get('Origin')!==origin))return json({error:'not found'},404);
  if(!['GET','POST'].includes(req.method))return json({error:'method not allowed'},405);
  if(req.method==='POST'&&req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  const ids=u.searchParams.getAll('id'),id=ids[0];if(ids.length>1||[...u.searchParams.keys()].some(k=>k!=='id')||(ids.length&&!ID(id)))return json({error:'invalid request'},400);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  // Owner email is permitted as an authenticated actor ID, never taken from JSON.
  if(!['owner','admin','driver'].includes(actor?.role)||typeof actor.id!=='string'||!actor.id.trim()||actor.id.length>200)return json({error:'unauthorized'},401);
  const trustedActor={id:actor.id,role:actor.role};
  if(req.method==='GET'){
   try{
    if(id){const row=await coordinator.readDriverStandard(trustedActor,id);return row?.booking?.id===id?json(row):json({error:'not found'},404);}
    const rows=await (includePushStatus?coordinator.listDriverStandard(trustedActor,true):coordinator.listDriverStandard(trustedActor));if(!Array.isArray(rows))throw Error();return json({bookings:rows});
   }catch{return json({error:'dispatch unavailable'},503)}
  }
  let b;try{b=await bounded(req);if(!id||!b||!statuses.has(b.status)||!WHOLE(b.expectedRevision)||!ID(b.commandId)||b.commandId.length>150||Object.keys(b).some(k=>!['status','expectedRevision','commandId','paymentMethod','bufferOverride','sponsor','reconcileServiceDate','correctFare'].includes(k))||!['status','expectedRevision','commandId'].every(k=>Object.hasOwn(b,k))||(Object.hasOwn(b,'paymentMethod')&&(b.status!=='ACCEPTED'||!['square','cash','cash_app','venmo'].includes(b.paymentMethod))))throw Error()}catch{return json({error:'invalid command'},400)}
  try{
   if(Object.hasOwn(b,'bufferOverride')&&(b.bufferOverride!==true||b.status!=='ACCEPTED'||trustedActor.role!=='owner'))return json({error:'invalid buffer override'},400);
   if(Object.hasOwn(b,'reconcileServiceDate')&&(trustedActor.role!=='owner'||b.status!=='COMPLETED'||typeof b.reconcileServiceDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.reconcileServiceDate)||!b.sponsor||!Object.hasOwn(b.sponsor,'manualRequesterPhone')||Object.hasOwn(b,'paymentMethod')||Object.hasOwn(b,'bufferOverride')))return json({error:'invalid historical completion'},400);
   if(Object.hasOwn(b,'correctFare')&&(b.correctFare!==true||trustedActor.role!=='owner'||!b.sponsor||b.paymentMethod||b.bufferOverride||Object.hasOwn(b,'reconcileServiceDate')||!['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED'].includes(b.status)))return json({error:'invalid sponsored fare correction'},400);
   if(Object.hasOwn(b,'sponsor')){
    const s=b.sponsor;
    if(trustedActor.role!=='owner'||!(['REQUESTED','ACCEPTED'].includes(b.status)||(b.status==='COMPLETED'&&Object.hasOwn(b,'reconcileServiceDate'))||b.correctFare===true)||Object.hasOwn(b,'paymentMethod')||!s||typeof s!=='object'||Object.keys(s).sort().join(',')!==['accountId','requesterVerified','reviewedFareCents','sponsorshipConfirmed',...(Object.hasOwn(s,'manualRequesterPhone')?['manualRequesterPhone']:[]),...(Object.hasOwn(s,'inquiryId')?['inquiryId']:[]),...(Object.hasOwn(s,'aboveThresholdApproved')?['aboveThresholdApproved']:[])].sort().join(',')||(Object.hasOwn(s,'aboveThresholdApproved')&&s.aboveThresholdApproved!==true)||(Object.hasOwn(s,'manualRequesterPhone')&&(Object.hasOwn(s,'inquiryId')||typeof s.manualRequesterPhone!=='string'||!/^\+[1-9][0-9]{7,14}$/.test(s.manualRequesterPhone)))||!ID(s.accountId)||s.requesterVerified!==true||s.sponsorshipConfirmed!==true||!WHOLE(s.reviewedFareCents)||s.reviewedFareCents===0)return json({error:'invalid sponsor approval'},400);
   }
   if(b.status==='REQUESTED'&&(!b.sponsor||!Object.hasOwn(b.sponsor,'manualRequesterPhone')))return json({error:'invalid sponsor assignment'},400);
   const record=await coordinator.readDriverStandard(trustedActor,id);
   if(!record||record.booking?.id!==id)return json({error:'not found'},404);
   if(b.bufferOverride===true&&record.booking.status!=='REQUESTED')return json({error:'buffer override requires pending acceptance'},409);
   // Revisions and terminal status are checked again atomically by the coordinator.
   let window;
   if(b.correctFare!==true&&b.status==='ACCEPTED'&&(record.booking.status==='REQUESTED'||trustedActor.role==='owner'&&['COMPLETED','CANCELLED','DECLINED'].includes(record.booking.status)))window=await resolveWindow({booking:record.booking,actor:trustedActor,now:clock()});
   const result=await coordinator.transitionDriverStandard(trustedActor,{id,expectedRevision:b.expectedRevision,commandId:b.commandId,status:b.status,...(window?{window}:{}),...(b.paymentMethod?{paymentMethod:b.paymentMethod}:{}),...(b.bufferOverride===true?{bufferOverride:true}:{}),...(b.sponsor?{sponsor:b.sponsor}:{}),...(b.correctFare===true?{correctFare:true}:{}),...(Object.hasOwn(b,'reconcileServiceDate')?{reconcileServiceDate:b.reconcileServiceDate}:{})});
   if(result?.status==='not_found')return json({error:'not found'},404);
   if(result?.status==='buffer_override_required')return json({error:'Completed standard ride buffer in effect',code:'BUFFER_OVERRIDE_REQUIRED'},409);
   if(result?.status!=='updated')return json({error:'dispatch conflict'},409);
   return json({ok:true,revision:result.revision});
  }catch{return json({error:'dispatch unavailable'},503)}
 };
}

