// Optional managed verification adapter; not mounted or configured. All
// transport, including tests, is supplied by a trusted server-side caller.
// No Twilio credential, response body, phone, or verification code is logged.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const sid=(prefix,x)=>typeof x==='string'&&new RegExp('^'+prefix+'[0-9a-fA-F]{32}$').test(x);
const canonical=x=>typeof x==='string'&&normalizeRiderPhone(x)===x;
export function createTwilioVerifyProvider({environment,serviceSid,accountSid,apiKeySid,apiKeySecret,fetcher}={}){
 if(environment!=='staging'||!sid('VA',serviceSid)||!sid('AC',accountSid)||!sid('SK',apiKeySid)||typeof apiKeySecret!=='string'||!/^[\x21-\x7e]{16,256}$/.test(apiKeySecret)||typeof fetcher!=='function')throw Error('Verification configuration unavailable');
 const base='https://verify.twilio.com/v2/Services/'+serviceSid+'/';
 const auth='Basic '+btoa(apiKeySid+':'+apiKeySecret);
 const call=async(path,params)=>{
  try{
   const r=await fetcher(base+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:auth,'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams(params).toString()});
   if(!r.ok)throw Error();
   return await r.json();
  }catch{throw Error('Verification provider unavailable')}
 };
 const exact=(r,phone,reference)=>r?.account_sid===accountSid&&r.service_sid===serviceSid&&r.to===phone&&r.channel==='sms'&&sid('VE',r.sid)&&(reference===undefined||r.sid===reference);
 return Object.freeze({
  async start({phone}={}){
   if(!canonical(phone))throw Error('Verification unavailable');
   const r=await call('Verifications',{To:phone,Channel:'sms'});
   if(!exact(r,phone)||r.status!=='pending')throw Error('Verification provider unavailable');
   return {reference:r.sid,phone,status:'pending'};
  },
  async check({reference,phone,code}={}){
   if(!canonical(phone)||!sid('VE',reference)||typeof code!=='string'||!/^\d{6}$/.test(code))throw Error('Verification unavailable');
   // Verify by the provider reference from the private challenge ledger, not a
   // new caller-controlled destination. A 404/timeout is never approval.
   const r=await call('VerificationCheck',{VerificationSid:reference,Code:code});
   if(!exact(r,phone,reference)||!['pending','approved','canceled','max_attempts_reached','deleted','failed','expired'].includes(r.status))throw Error('Verification provider unavailable');
   return {reference,phone,status:r.status};
  }
 });
}
