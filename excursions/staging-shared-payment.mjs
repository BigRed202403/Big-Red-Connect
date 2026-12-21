import {stagingManualEnabled,stagingManualActor,stagingManualObject,MANUAL_EXCURSION_FIXTURE_KEY,MANUAL_EXCURSION_FIXTURE_RIDER,isManualFixtureItinerary} from './staging-manual-excursion.mjs';
import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
import {sharedPaymentView} from './shared-payment-view.mjs';
export const SHARED_OWNER_PATH='/secure-admin/excursions/manual-payments';
export const stagingSharedEnabled=env=>stagingManualEnabled(env)&&env.EXCURSION_SHARED_LEDGER_ENABLED==='true';
const id=x=>typeof x==='string'&&/^excursion-manual-[a-f0-9]{64}$/.test(x);
const command=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(x);
const whole=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const base=['action','bookingId'];
export function validateFixturePayment(b){
 if(!id(b?.bookingId))return false;
 if(b.action==='read')return exact(b,base);
 if(['approve','cancel','arrive','start','finish'].includes(b.action))return exact(b,[...base,'commandId','expectedRevision'])&&command(b.commandId)&&whole(b.expectedRevision);
 if(b.action==='manual')return exact(b,[...base,'commandId','expectedRevision','purpose','method','amountCents','confirmedReceived'])&&command(b.commandId)&&whole(b.expectedRevision)&&['reservation','balance','tip'].includes(b.purpose)&&['cash','venmo','cash_app'].includes(b.method)&&whole(b.amountCents)&&b.amountCents>0&&b.confirmedReceived===true;
 if(b.action==='square_begin')return exact(b,[...base,'attemptId','expectedRevision','purpose','amountCents'])&&command(b.attemptId)&&b.attemptId.length<=36&&whole(b.expectedRevision)&&['reservation','balance'].includes(b.purpose)&&whole(b.amountCents)&&b.amountCents>0;
 if(['square_inspect','square_recover','square_close'].includes(b.action))return exact(b,[...base,'attemptId'])&&command(b.attemptId);
 return false;
}
const json=(b,status)=>Response.json(b,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export async function handleStagingSharedPayment(request,env,ctx,{authenticate=createStagingOwnerAuthenticator({ctx,env})}={}){
 const u=new URL(request.url);
 if(!stagingSharedEnabled(env)||u.origin!==env.EXCURSION_STAGING_ORIGIN||u.pathname!==SHARED_OWNER_PATH||u.search||request.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'not found'},404);
 if(request.method!=='POST')return json({error:'method not allowed'},405);
 if(request.headers.get('Origin')!==u.origin)return json({error:'forbidden'},403);
 const actor=await authenticate(request,env);if(!stagingManualActor(actor,env))return json({error:'unauthorized'},401);
 let b;try{
  if(request.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!request.body)throw Error();
  const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4096){await reader.cancel();throw Error()}s+=decoder.decode(value,{stream:true})}s+=decoder.decode()}finally{reader.releaseLock()}
  b=JSON.parse(s);if(!validateFixturePayment(b))throw Error();
 }catch{return json({error:'invalid request'},400)}
 try{
  const stub=env.RESERVATION_LOCK.getByName(MANUAL_EXCURSION_FIXTURE_KEY);
  return json(await stub.manageFixturePayment(b,actor),200);
 }catch{return json({error:'payment action requires review'},409)}
}
// Private RPC on the synthetic named staging object only. No real rider identity
// or production namespace, caller-supplied clock, provider token or verified flag.
export async function manageFixturePayment({env,ctx,impl,b,actor,now=Date.now()}){
 if(!stagingSharedEnabled(env)||!stagingManualObject(ctx,env)||!stagingManualActor(actor,env)||!validateFixturePayment(b))throw Error('Fixture unavailable');
 const bookingId=b.bookingId;
 const owned=impl.readOwnedContext(bookingId,{role:'rider',id:MANUAL_EXCURSION_FIXTURE_RIDER});
 const ownerRow=impl.sql.exec('SELECT owner_id FROM owner_excursion_requests WHERE booking_id=?',bookingId).toArray()[0];
 if(!owned||ownerRow?.owner_id!==actor.id||!isManualFixtureItinerary(owned.booking.itinerary))throw Error('Fixture unavailable');
 const view=()=>{
  const current=impl.readOwnedContext(bookingId,{role:'rider',id:MANUAL_EXCURSION_FIXTURE_RIDER});
  const payment=impl.storage.transactionSync(()=>sharedPaymentView(impl.sql,bookingId,Date.now(),{owner:true,force:true}));
  const active=impl.sql.exec("SELECT attempt_id,state,checkout FROM shared_square_checkouts WHERE booking_id=? AND state IN ('prepared','submitted','created','closing','late') LIMIT 1",bookingId).toArray()[0];
  const checkout=active?{attemptId:active.attempt_id,state:active.state,...(active.state==='created'&&active.checkout?{url:JSON.parse(active.checkout).url}:{})}:null;
  return {bookingId,status:current.booking.status,revision:payment.revision,pickupMs:current.booking.pickupMs,payment,checkout,sandboxEnabled:env.EXCURSION_SQUARE_BOOKING_ENABLED==='true'};
 };
 if(b.action==='read')return view();
 if(['approve','cancel','arrive','start','finish'].includes(b.action)){
  const cmd={id:bookingId,commandId:'fixture:'+b.commandId,expectedRevision:b.expectedRevision};
  const result=['arrive','start','finish'].includes(b.action)?impl.executeOperationalTiming({...cmd,action:b.action},actor,now):impl.execute({...cmd,action:b.action,input:b.action==='approve'?{repositionMinutes:0,bufferMinutes:0}: {reason:'driver'}},now);
  if(!result.ok)throw Error('Booking transition unavailable');
 }else if(b.action==='manual'){
  const input={bookingId,commandId:'fixture:'+b.commandId,expectedRevision:b.expectedRevision,method:b.method,reference:'synthetic:'+b.commandId,amountCents:b.amountCents,confirmedReceived:true,actor};
  if(b.purpose==='reservation')impl.recordSharedReservation({...input,alternateApproved:true,establishedCustomer:true,goodPaymentStanding:true},now);
  else if(b.purpose==='balance')impl.recordAcknowledgedSharedBalance(input,now);
  else impl.recordSharedTip(input,now);
 }else{
  if(env.EXCURSION_SQUARE_BOOKING_ENABLED!=='true')throw Error('Sandbox unavailable');
  const attemptId=b.attemptId;
  if(b.action==='square_begin')impl.beginSharedSquareCheckout({bookingId,attemptId,expectedRevision:b.expectedRevision,purpose:b.purpose,amountCents:b.amountCents,bookingReference:'s-'+attemptId,idempotencyKey:'s-'+attemptId,actor},now);
  const row=impl.sharedSquare.get(attemptId);
  if(row?.booking_id!==bookingId)throw Error('Checkout unavailable');
  const transport=impl.sharedSquareTransport(attemptId,{accessToken:env.SQUARE_SANDBOX_ACCESS_TOKEN,locationId:env.SQUARE_SANDBOX_LOCATION_ID,apiVersion:env.SQUARE_SANDBOX_API_VERSION});
  if(b.action==='square_begin'&&row.state==='prepared')await impl.createSharedSquareLink({attemptId,actor},now,transport);
  else if(b.action==='square_recover')await impl.recoverSharedSquareLink({attemptId,actor},now,transport);
  else if(b.action==='square_close')await impl.closeSharedSquareLink({attemptId,actor},now,transport);
  else if(b.action==='square_inspect'&&['created','closing'].includes(row.state)){
   const inspect=row.purpose==='reservation'?transport.inspectReservation:transport.inspectBalance;
   const result=await inspect(row.intent,row.checkout);
   if(result.status==='paid')impl.applyVerifiedSharedSquareReceipt({attemptId,payment:result.payment,actor},Date.now());
  }
 }
 return view();
}
