// Production refund-only adapter, no saved-card or payment creation capabilities.
import {sharedLedgerEnabled} from './shared-payment-production-gate.mjs';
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
 return {readRefund,readSharedRefund,refundReservation};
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

