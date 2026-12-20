// Owner-only financial boundary. No charge initiation or browser-controlled amounts.
import {readDriverPayment} from './financial-reconciliation.mjs';
import {resolveSettlementReceipt} from './settlement-receipt-resolver.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const methods=new Set(['square','cash','cash_app','venmo']);
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export const standardSettlementEnabled=e=>e?.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_STANDARD_SETTLEMENT_ENABLED==='true'&&e.EXCURSION_STANDARD_BOOKINGS_READY==='true'&&e.EXCURSION_SHARED_DISPATCH_READY==='true'&&e.EXCURSION_LEGACY_BOOKINGS_FENCED==='true'&&e.EXCURSION_ADMIN_ENABLED==='true';
export function standardFareTerms(booking,chosen){
 const amount=booking?.pricing?.estimate;
 const fareCents=Math.round(amount*100);
 if(typeof amount!=='number'||!Number.isSafeInteger(fareCents)||fareCents<0||Math.abs(amount*100-fareCents)>0.000001)throw Error('Reviewed fare required');
 const preferred=booking.metadata?.paymentPreference;
 const mapped=preferred==='card'?'square':methods.has(preferred)?preferred:null;
 if(chosen!==undefined&&!methods.has(chosen))throw Error('Invalid tender');
 // Explicit selection for assisted bookings without a preference; cannot silently
 // override a rider's requested method.
 if(mapped&&chosen!==undefined&&chosen!==mapped)throw Error('Payment method differs from rider preference');
 const paymentMethod=mapped??chosen;
 if(!methods.has(paymentMethod))throw Error('Payment method required');
 return {fareCents,paymentMethod};
}
export function readStandardSettlement(coordinator,actor,bookingId){
 if(actor?.role!=='owner'||!id(bookingId)||!coordinator.standardRiders.isManaged(bookingId))return null;
 const v=readDriverPayment(coordinator.sql,bookingId);
 return v?.rideKind==='standard'?v:null;
}
export async function settleStandardReceived(coordinator,actor,command,now=Date.now()){
 if(actor?.role!=='owner'||!actor.id||!id(command?.id)||!Number.isSafeInteger(command.expectedRevision)||command.expectedRevision<1||!['record_received','verify_square'].includes(command.action)||(command.action==='record_received'&&command.confirmedReceived!==true)||!coordinator.standardRiders.isManaged(command.id))return {status:'conflict'};
 const old=readStandardSettlement(coordinator,actor,command.id);
 // Lost response: a settled booking is never collected again. Only the immediately
 // preceding financial revision and matching method/action may replay.
 if(old?.status==='paid'&&old.revision===command.expectedRevision+1&&old.recordedReceiptsCents>0&&((command.action==='verify_square')===(old.paymentMethod==='square')))return {status:'paid',revision:old.revision};
 if(!old||old.revision!==command.expectedRevision)return {status:'conflict'};
 // Verified Square intent only. Never trust a provider reference or amount from HTTP.
 const receipt=await resolveSettlementReceipt({sql:coordinator.sql,intents:coordinator.paymentIntents,bookingId:command.id,expectedRevision:command.expectedRevision,action:command.action,actor:{id:actor.id,role:'driver',csrfVerified:true,confirmedReceived:command.confirmedReceived===true}});
 if(receipt?.rideKind!=='standard'||receipt.verified!==true)return {status:'conflict'};
 const result=receipt.method==='square'?coordinator.finalizeStandardSquare({bookingId:command.id,paymentReference:receipt.reference,expectedRevision:command.expectedRevision},now):coordinator.recordStandardTender({bookingId:command.id,reference:receipt.reference,method:receipt.method,amountCents:receipt.amountCents,confirmedBy:actor.id,expectedRevision:command.expectedRevision},now);
 return result?.ok===true?{status:'paid',revision:result.revision}:{status:'conflict'};
}
async function body(req){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
 try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>1024){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
 return JSON.parse(s);
}
export function createProductionStandardSettlementHost({origin,authenticate,coordinator}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof authenticate!=='function')throw Error('Trusted settlement boundary required');
 return async(req,env)=>{
  const u=new URL(req.url),read=u.pathname==='/secure-admin/driver/payment',write=u.pathname==='/secure-admin/driver/settlement';
  if(!standardSettlementEnabled(env)||u.origin!==origin||(!read&&!write)||req.headers.get('Sec-Fetch-Site')==='cross-site'||(req.headers.has('Origin')&&req.headers.get('Origin')!==origin))return json({error:'not found'},404);
  if(req.method!==(read?'GET':'POST'))return json({error:'method not allowed'},405);
  if(write&&req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  let actor;try{actor=await authenticate(req,env)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='owner'||!actor.id)return json({error:'unauthorized'},401);
  try{
   if(read){const ids=u.searchParams.getAll('id');if(ids.length!==1||!id(ids[0])||[...u.searchParams.keys()].some(k=>k!=='id'))return json({error:'invalid booking'},400);const v=await coordinator.readStandardSettlement(actor,ids[0]);return v?.bookingId===ids[0]?json(v):json({error:'not found'},404)}
   let b;try{b=await body(req);if(u.search||!id(b?.id)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<1||!['verify_square','record_received'].includes(b.action)||Object.keys(b).some(k=>!['id','expectedRevision','action','confirmedReceived'].includes(k))||(b.action==='record_received'&&b.confirmedReceived!==true))throw Error()}catch{return json({error:'invalid action'},400)}
   const result=await coordinator.settleStandardReceived(actor,b);
   return result?.status==='paid'?json({ok:true,revision:result.revision}):json({error:'settlement requires review'},409);
  }catch{return json({error:'settlement requires review'},409)}
 };
}
