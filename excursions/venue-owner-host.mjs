// Authenticated owner only. No untrusted customer IDs, financial amounts or sender addresses.
import {centralServiceDate,venueWeek,autoVenueSendWindow,validVenueEmailHash} from './venue-billing.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x);
export const venueOwnerPath='/secure-admin/standard-bookings/venue-billing';
const methods={card:true,square_gift_card:false,bank_account:false,buy_now_pay_later:false,cash_app_pay:true};
export function privateVenueAccount(env,accountId){
 if(!id(accountId))return null;
 try{
  const records=JSON.parse(env.EXCURSION_VENUE_ACCOUNTS??'null');const a=Object.hasOwn(records??{},accountId)?records[accountId]:null;
  if(!a||a.active!==true||typeof a.customerId!=='string'||!a.customerId||a.customerId.length>200||a.customerId.trim()!==a.customerId)return null;
  return {customerId:a.customerId,...(env.EXCURSION_VENUE_AUTO_EMAIL_ACCOUNT===accountId&&validVenueEmailHash(a.autoEmailRecipientHash)?{autoEmailRecipientHash:a.autoEmailRecipientHash}:{}),terms:a.termsConfirmed===true&&a.dueUponReceipt===true&&a.deliveryMethod==='SHARE_MANUALLY'&&a.acceptedPaymentMethods&&Object.keys(a.acceptedPaymentMethods).length===Object.keys(methods).length&&Object.keys(methods).every(k=>a.acceptedPaymentMethods[k]===methods[k])?{termsConfirmed:true,deliveryMethod:'SHARE_MANUALLY',acceptedPaymentMethods:methods}:null};
 }catch{return null}
}
export const venueOwnerEnabled=e=>e?.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_ADMIN_ENABLED==='true'&&e.EXCURSION_VENUE_BILLING_ENABLED==='true';
// A read-only acceptance mode, mutually exclusive with all activation flags.
export const venuePreflightEnabled=e=>e?.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_ADMIN_ENABLED==='true'&&e.EXCURSION_VENUE_PREFLIGHT_ENABLED==='true'&&[e.EXCURSION_VENUE_BILLING_ENABLED,e.BRC_VENUE_INTAKE_ENABLED,e.EXCURSION_VENUE_BILLING_LIVE_ENABLED].every(v=>v===undefined||v==='false');
function inactiveVenueCustomer(env,accountId){
 if(!id(accountId))return null;
 try{const records=JSON.parse(env.EXCURSION_VENUE_ACCOUNTS??'null');const a=Object.hasOwn(records??{},accountId)?records[accountId]:null;return a?.active===false&&a.termsConfirmed===false&&typeof a.customerId==='string'&&a.customerId.length>0&&a.customerId.length<=200&&a.customerId.trim()===a.customerId?a.customerId:null;}catch{return null;}
}
// Safe owner-only browser entry point while all venue activation gates remain off.
function preflightPage(env){
 let accounts=[];
 try{accounts=Object.keys(JSON.parse(env.EXCURSION_VENUE_ACCOUNTS??'{}')).filter(a=>inactiveVenueCustomer(env,a)).slice(0,20)}catch{}
 const nonce=crypto.randomUUID();
 const options=accounts.map(a=>'<option value="'+a+'">'+a+'</option>').join('');
 const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Venue billing preflight</title><style nonce="${nonce}">body{font:16px system-ui;color:#eee;background:#171717;max-width:640px;margin:32px auto;padding:16px}button,select{font:inherit;padding:12px;margin:8px 0;width:100%}a{color:#eee}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><main><a href="/secure-admin/command-center">Return to Command Center</a><h1>Venue billing preflight</h1><p>Venue intake and live billing are disabled. This checks the configured customer, location and token permissions without creating financial records.</p><label for="venue">Venue account</label><select id="venue">${options}</select><button id="probe" ${accounts.length?'':'disabled'}>Verify Square permissions</button><pre id="result" role="status">Not checked</pre></main><script nonce="${nonce}">const button=document.getElementById('probe'),result=document.getElementById('result');button.addEventListener('click',async()=>{button.disabled=true;result.textContent='Checking…';try{const response=await fetch(location.pathname,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'probe',accountId:document.getElementById('venue').value})});const v=await response.json();if(!response.ok)throw Error();result.textContent=JSON.stringify({status:v.status,readVerified:v.readVerified===true,writeScopesVerified:v.writeScopesVerified===true,missingScopes:Array.isArray(v.missingScopes)?v.missingScopes:[]},null,2)}catch{result.textContent='Verification unavailable. Review required.'}finally{button.disabled=false}});</script></html>`;
 return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
}
export const venueProviderEnabled=e=>venueOwnerEnabled(e)&&e.EXCURSION_VENUE_BILLING_LIVE_ENABLED==='true';
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
async function bounded(req){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const rd=req.body.getReader(),dec=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
 try{while(true){const {done,value}=await rd.read();if(done)break;n+=value.byteLength;if(n>2048){await rd.cancel();throw Error()}s+=dec.decode(value,{stream:true})}s+=dec.decode()}finally{rd.releaseLock()}
 return JSON.parse(s);
}
export function createVenueOwnerHost({origin,authenticate,listInquiries,dispatch}){
 return async(req,env)=>{
  const u=new URL(req.url);
  const enabled=venueOwnerEnabled(env),preflight=venuePreflightEnabled(env);
  if((!enabled&&!preflight)||u.origin!==origin||u.pathname!==venueOwnerPath||u.search||req.headers.get('Sec-Fetch-Site')==='cross-site'||(req.headers.has('Origin')&&req.headers.get('Origin')!==origin))return json({error:'not found'},404);
  const actor=await authenticate(req,env);if(actor?.role!=='owner'||!actor.id)return json({error:'unauthorized'},401);
  if(req.method==='GET'){if(!enabled)return req.headers.get('Accept')?.includes('text/html')?preflightPage(env):json({status:'preflight_only'});try{return json({inquiries:await listInquiries(actor),batches:await dispatch(actor,{action:'list'})})}catch{return json({error:'unavailable'},503)}}
  if(req.method!=='POST'||req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  try{
   const b=await bounded(req);if(!b||!id(b.accountId)||!['probe','sync','publish','reconcile'].includes(b.action))throw Error();
   if(!enabled&&b.action!=='probe')return json({error:'not found'},404);
   let keys=['action','accountId'];
   if(b.action!=='probe'){if(venueWeek(b.periodStart).start!==b.periodStart)throw Error();keys.push('periodStart')}
   if(b.action==='publish'){if((typeof b.invoiceId!=='string'||!/^[-A-Za-z0-9_:]{1,200}$/.test(b.invoiceId))||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<0||!Number.isSafeInteger(b.totalCents)||b.totalCents<=0||b.explicitPublish!==true)throw Error();keys.push('invoiceId','expectedVersion','totalCents','explicitPublish')}
   if(Object.keys(b).length!==keys.length||!keys.every(k=>Object.hasOwn(b,k)))throw Error();
   return json(await dispatch(actor,b));
  }catch{return json({error:'review required'},409)}
 };
}
export async function runVenueOwnerCommand({env,actor,command,outbox,provider,now=Date.now()}){
 if(actor?.role!=='owner')return {status:'unavailable'};
 if(venuePreflightEnabled(env)){
  const customerId=command.action==='probe'?inactiveVenueCustomer(env,command.accountId):null;
  return customerId?provider.verifyPermissions(customerId):{status:'unavailable'};
 }
 if(!venueOwnerEnabled(env))return {status:'unavailable'};
 if(command.action==='list')return outbox.list(actor);
 const account=privateVenueAccount(env,command.accountId);
 if(!account)return {status:'unavailable'};
 const {customerId}=account;
 const check=await provider.verifyAccount(customerId,{reconciliation:true});
 if(command.action==='probe')return {status:check.status,writeScopesVerified:false};
 if(!venueProviderEnabled(env)||!account.terms)return {status:'activation_pending'};
 const args={actor,accountId:command.accountId,periodStart:command.periodStart,customerId};
 if(command.action==='sync'||command.action==='auto'){
  const today=centralServiceDate(now),week=venueWeek(command.periodStart),auto=account.autoEmailRecipientHash&&autoVenueSendWindow(command.periodStart,now);
  const close=today>=week.close&&(!account.autoEmailRecipientHash||today!==week.close||auto);
  const existing=outbox.read(actor,args.accountId,args.periodStart);
  const dueDate=existing?.dueDate??today;
  if(command.action==='auto'&&!auto)return {status:'activation_pending'};
  const terms={...account.terms,dueDate,...(auto?{deliveryMethod:'EMAIL',recipientEmailHash:account.autoEmailRecipientHash}:{})};
  if(command.action==='sync')return outbox.sync({...args,close,terms});
  if(!existing||existing.state==='review'||existing.deliveryMethod==='SHARE_MANUALLY')return {status:'review_pending'};
  if(!existing.invoiceId){
   const result=await outbox.sync({...args,close:true,terms});
   if(result.status!=='draft')return result;
  }
  const ready=outbox.read(actor,args.accountId,args.periodStart);
  if(!ready||!['draft','publish_pending'].includes(ready.state)||ready.deliveryMethod!=='EMAIL'||ready.dueDate!==today||ready.totalCents<=0)return {status:'review_pending'};
  return outbox.publish({...args,invoiceId:ready.invoiceId,expectedVersion:ready.invoiceVersion,totalCents:ready.totalCents,automaticWeeklyEmail:true,autoEmailRecipientHash:account.autoEmailRecipientHash});
 }
 if(command.action==='publish')return outbox.publish({...args,invoiceId:command.invoiceId,expectedVersion:command.expectedVersion,totalCents:command.totalCents,explicitPublish:command.explicitPublish});
 if(command.action==='reconcile')return outbox.reconcile({...args,merchantId:check.merchantId});
 return {status:'unavailable'};
}
