import {readCoordinatorPaymentHistory} from './coordinator-payment-history.mjs';
// Production refund-only adapter, no saved-card or payment creation capabilities.
import {sharedLedgerEnabled,sharedLedgerOwnerAuthorized} from './shared-payment-production-gate.mjs';
import {RefundService} from './refund-service.mjs';
import {drainRefundQueue} from './refund-queue.mjs';
const text=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=500;
const enabled=e=>e?.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_LIVE_PAYMENT_ENABLED==='true'&&e.EXCURSION_LIVE_REFUNDS_ENABLED==='true';
export function createLiveRefundAdapter({env,fetcher=fetch}={}){
 if(!enabled(env)||![env.SQUARE_LIVE_ACCESS_TOKEN,env.SQUARE_LIVE_LOCATION_ID,env.SQUARE_LIVE_API_VERSION].every(text))throw Error('Live refund disabled');
 async function call(path,method='GET',body){
  const r=await fetcher('https://connect.squareup.com/v2'+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+env.SQUARE_LIVE_ACCESS_TOKEN,'Square-Version':env.SQUARE_LIVE_API_VERSION,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok)throw Error('Refund outcome requires review');const data=await r.json();if(data?.errors?.length)throw Error('Refund outcome requires review');return data;
 }
 async function readRefundAmount(refundId,{paymentId,amountCents}){
  if(!text(refundId)||!text(paymentId)||!Number.isSafeInteger(amountCents)||amountCents<=0)throw Error('Invalid refund');
  const r=(await call('/refunds/'+encodeURIComponent(refundId))).refund;
  if(r?.id!==refundId||r.payment_id!==paymentId||r.location_id!==env.SQUARE_LIVE_LOCATION_ID||r.amount_money?.amount!==amountCents||r.amount_money?.currency!=='USD'||!['PENDING','COMPLETED','FAILED','REJECTED'].includes(r.status)||r.unlinked===true)throw Error('Refund not verified');
  return {reference:r.id,paymentId,amountCents,status:r.status,verified:r.status==='COMPLETED'};
 }
 async function readRefund(refundId,expected){
  if(expected?.amountCents!==6000)throw Error('Invalid refund');
  return readRefundAmount(refundId,expected);
 }
 async function readSharedRefund(refundId,expected){
  if(!sharedLedgerEnabled(env))throw Error('Shared refund disabled');
  return readRefundAmount(refundId,expected);
 }
 async function refundReservation({paymentId,amountCents,idempotencyKey,authorized}){
  if(authorized!==true||!text(paymentId)||amountCents!==6000||!text(idempotencyKey)||idempotencyKey.length>45)throw Error('Invalid refund obligation');
  const r=(await call('/refunds','POST',{payment_id:paymentId,amount_money:{amount:6000,currency:'USD'},idempotency_key:idempotencyKey,reason:'Big Red Connect reservation refund'})).refund;
  if(!text(r?.id))throw Error('Refund outcome requires review');
  return readRefund(r.id,{paymentId,amountCents});
 }
 async function refundShared({paymentId,amountCents,idempotencyKey,authorized}){
  if(!sharedLedgerEnabled(env)||authorized!==true||!text(paymentId)||!Number.isSafeInteger(amountCents)||amountCents<=0||!text(idempotencyKey)||idempotencyKey.length>45)throw Error('Invalid shared refund obligation');
  const r=(await call('/refunds','POST',{payment_id:paymentId,amount_money:{amount:amountCents,currency:'USD'},idempotency_key:idempotencyKey,reason:'Big Red Connect reservation refund'})).refund;
  if(!text(r?.id))throw Error('Refund outcome requires review');
  return readSharedRefund(r.id,{paymentId,amountCents});
 }
 return {readRefund,readSharedRefund,refundReservation,refundShared};
}
export async function runLiveRefundQueue({env,coordinator,actor,squareFactory=createLiveRefundAdapter}={}){
 if(!enabled(env)||actor?.role!=='owner'||typeof env.EXCURSION_OWNER_EMAIL!=='string'||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase())throw Error('Owner refund authorization required');
 const square=squareFactory({env}),service=new RefundService({storage:coordinator.storage,square,loadObligation:id=>coordinator.refundObligation(id)});
 return drainRefundQueue({coordinator,service,limit:10});
}
export function createOwnerRefundHost({origin,authenticate,dispatch}={}){
 if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||typeof authenticate!=='function'||typeof dispatch!=='function')throw Error('Owner required');
 const json=(b,status)=>Response.json(b,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 return async(req,env)=>{
  const u=new URL(req.url);if(!enabled(env)||u.origin!==origin||u.pathname!=='/secure-admin/excursions/refunds'||u.search)return json({error:'not found'},404);
  if(req.method!=='POST')return json({error:'method not allowed'},405);
  if(req.headers.get('Origin')!==origin||req.headers.get('Sec-Fetch-Site')==='cross-site'||req.body!==null)return json({error:'forbidden'},403);
  try{const actor=await authenticate(req,env);if(actor?.role!=='owner')return json({error:'unauthorized'},401);const r=await dispatch({id:actor.id,role:'owner'});if(!['completed','pending','review'].every(k=>Number.isSafeInteger(r?.[k])&&r[k]>=0))throw Error();return json({completed:r.completed,pending:r.pending,review:r.review},200)}catch{return json({error:'refund review required'},503)}
 };
}


// Exact shared receipt refund, with a durable provider claim before any live IO.
// The authorized owner selects a receipt; the coordinator calculates the amount.
export async function runSharedRefund({env,coordinator:c,actor,bookingId,paymentReference,expectedRevision,clock=Date.now,squareFactory=createLiveRefundAdapter}){
 if(!sharedLedgerOwnerAuthorized(env,actor)||env.EXCURSION_ENVIRONMENT!=='production'||!text(bookingId)||!text(paymentReference))throw Error('Shared refund unavailable');
 const first=(q,...args)=>c.sql.exec(q,...args).toArray()[0];
 const get=key=>first('SELECT * FROM shared_refund_attempts WHERE refund_key=?',key);
 const claim=c.storage.transactionSync(()=>{
  const pending=first("SELECT * FROM shared_refund_attempts WHERE booking_id=? AND state!='APPLIED'",bookingId);
  if(pending){if(pending.payment_id!==paymentReference)throw Error('Another refund requires review');return pending}
  const h=readCoordinatorPaymentHistory(c.sql,bookingId,clock());
  const booking=JSON.parse(first('SELECT record FROM booking_state WHERE id=?',bookingId)?.record??'null');
  const row=first("SELECT * FROM shared_square_checkouts WHERE booking_id=? AND reference=? AND state IN ('applied','late')",bookingId,paymentReference);
  if(!h?.tracked||h.revision!==expectedRevision||!row||!booking||JSON.parse(row.checkout).locationId!==env.SQUARE_LIVE_LOCATION_ID)throw Error('Refund obligation unavailable or stale');
  let amountCents;
  if(row.state==='late'){
   amountCents=JSON.parse(row.intent).amountCents-h.lateRefunds.filter(r=>r.paymentReference===paymentReference).reduce((n,r)=>n+r.amountCents,0);
  }else{
   const receipt=h.receipts.find(r=>r.reference===paymentReference&&r.method==='square'&&r.purpose==='reservation');
   if(!receipt||!h.terminal||booking.refundStatus!=='pending')throw Error('No qualifying reservation refund');
   amountCents=Math.min(booking.refundDueCents,receipt.amountCents-h.refunds.filter(r=>r.paymentReference===paymentReference).reduce((n,r)=>n+r.amountCents,0));
  }
  if(!Number.isSafeInteger(amountCents)||amountCents<=0)throw Error('No refundable amount');
  const key='brc-'+crypto.randomUUID();
  c.sql.exec("INSERT INTO shared_refund_attempts VALUES (?,?,?,?,?,'SUBMITTED',NULL)",key,bookingId,paymentReference,amountCents,row.state);
  return get(key);
 });
 if(['FAILED','REJECTED'].includes(claim.state))throw Error('Refund requires owner review');
 const square=squareFactory({env});
 const result=claim.refund_ref?await square.readSharedRefund(claim.refund_ref,{paymentId:claim.payment_id,amountCents:claim.amount_cents}):await square.refundShared({paymentId:claim.payment_id,amountCents:claim.amount_cents,idempotencyKey:claim.refund_key,authorized:true});
 if(result?.paymentId!==claim.payment_id||result.amountCents!==claim.amount_cents||!text(result.reference)||!['PENDING','COMPLETED','FAILED','REJECTED'].includes(result.status)||result.verified!==(result.status==='COMPLETED'))throw Error('Refund verification mismatch');
 c.storage.transactionSync(()=>{
  const latest=get(claim.refund_key);
  if(latest.refund_ref&&latest.refund_ref!==result.reference)throw Error('Conflicting refund reference');
  if(latest.state==='APPLIED'||latest.state==='COMPLETED'&&result.status!=='COMPLETED')return;
  c.sql.exec('UPDATE shared_refund_attempts SET state=?,refund_ref=? WHERE refund_key=?',result.status,result.reference,claim.refund_key);
 });
 if(result.status!=='COMPLETED')return {status:result.status==='PENDING'?'pending':'review_required'};
 const existing=first('SELECT payload FROM shared_payment_refunds WHERE reference=? AND booking_id=?',result.reference,bookingId);
 if(existing){const r=JSON.parse(existing.payload).refund;if(r.paymentReference!==claim.payment_id||r.amountCents!==claim.amount_cents)throw Error('Refund ledger conflict')}
 else{
  const h=readCoordinatorPaymentHistory(c.sql,bookingId,clock());
  const input={bookingId,commandId:'shared-refund:'+claim.refund_key,expectedRevision:h.revision,paymentReference:claim.payment_id,reference:result.reference,amountCents:claim.amount_cents,actor};
  if(claim.receipt_state==='late')c.applyVerifiedLateSquareRefund(input,clock());
  else c.applySharedReservationRefund({...input,providerVerified:true},clock());
 }
 c.sql.exec("UPDATE shared_refund_attempts SET state='APPLIED' WHERE refund_key=?",claim.refund_key);
 return {status:'completed'};
}

export async function drainSharedRefundQueue({env,coordinator:c,actor,limit=10}){
 const summary={completed:0,pending:0,review:0};
 if(!sharedLedgerOwnerAuthorized(env,actor)||env.EXCURSION_ENVIRONMENT!=='production')return summary;
 const rows=c.sql.exec("SELECT booking_id,payment_id FROM shared_refund_attempts WHERE state!='APPLIED' ORDER BY booking_id LIMIT ?",limit).toArray();
 const seen=new Set(rows.map(r=>r.booking_id));
 if(rows.length<limit){
  const candidates=c.sql.exec("SELECT s.booking_id,s.reference AS payment_id,s.state FROM shared_square_checkouts s JOIN booking_state b ON b.id=s.booking_id WHERE s.state='late' OR (s.state='applied' AND s.purpose='reservation' AND json_extract(b.record,'$.refundStatus')='pending') ORDER BY s.booking_id LIMIT ?",limit*5).toArray();
  for(const row of candidates){
   if(seen.has(row.booking_id)||rows.length>=limit)continue;
   try{
    const h=readCoordinatorPaymentHistory(c.sql,row.booking_id,Date.now());
    if(row.state==='applied'){
     const receipt=h?.receipts.find(r=>r.reference===row.payment_id&&r.method==='square'&&r.purpose==='reservation');
     if(!receipt||!h.terminal||h.refunds.filter(r=>r.paymentReference===receipt.reference).reduce((n,r)=>n+r.amountCents,0)>=receipt.amountCents)continue;
    }
    rows.push(row);seen.add(row.booking_id);
   }catch{summary.review++}
  }
 }
 for(const row of rows){
  try{
   const h=readCoordinatorPaymentHistory(c.sql,row.booking_id,Date.now());
   const r=await runSharedRefund({env,coordinator:c,actor,bookingId:row.booking_id,paymentReference:row.payment_id,expectedRevision:h?.revision});
   summary[r.status==='completed'?'completed':r.status==='pending'?'pending':'review']++;
  }catch{summary.review++}
 }
 try{await c.flushProjection()}catch{}
 return summary;
}
