import test from 'node:test';
import assert from 'node:assert/strict';
import {createTwilioVerifyProvider} from './twilio-verify-provider.mjs';
const serviceSid='VA'+'1'.repeat(32),accountSid='AC'+'2'.repeat(32),apiKeySid='SK'+'3'.repeat(32),reference='VE'+'4'.repeat(32),apiKeySecret='fixture-not-real-secret',phone='+14055550123';
const config={environment:'staging',serviceSid,accountSid,apiKeySid,apiKeySecret};
const payload=(status,change={})=>({sid:reference,service_sid:serviceSid,account_sid:accountSid,to:phone,channel:'sms',status,...change});
const ok=x=>Response.json(x);
test('start and check use fixed Verify endpoint, HTTPS, no redirect, exact provider reference and form encoding',async()=>{
 const calls=[];
 const p=createTwilioVerifyProvider({...config,fetcher:async(url,opts)=>{calls.push({url,opts});return ok(payload(calls.length===1?'pending':'approved'))}});
 assert.deepEqual(await p.start({phone}),{reference,phone,status:'pending'});
 assert.deepEqual(await p.check({reference,phone,code:'123456'}),{reference,phone,status:'approved'});
 assert.equal(calls.length,2);
 for(const x of calls){assert.equal(x.opts.method,'POST');assert.equal(x.opts.redirect,'error');assert.equal(x.opts.headers.Authorization,'Basic '+btoa(apiKeySid+':'+apiKeySecret));assert.equal(x.opts.headers['Content-Type'],'application/x-www-form-urlencoded')}
 assert.equal(calls[0].url,'https://verify.twilio.com/v2/Services/'+serviceSid+'/Verifications');
 assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].opts.body)),{To:phone,Channel:'sms'});
 assert.equal(calls[1].url,'https://verify.twilio.com/v2/Services/'+serviceSid+'/VerificationCheck');
 assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[1].opts.body)),{VerificationSid:reference,Code:'123456'});
});
test('invalid service, account, destination, challenge reference or channel never produces verified identity',async()=>{
 for(const change of [{account_sid:'AC'+'0'.repeat(32)},{service_sid:'VA'+'0'.repeat(32)},{to:'+14055550124'},{sid:'VE'+'0'.repeat(32)},{channel:'call'},{status:'unexpected'}]){
  const p=createTwilioVerifyProvider({...config,fetcher:async()=>ok(payload('approved',change))});
  await assert.rejects(p.check({reference,phone,code:'123456'}),/Verification provider unavailable/);
 }
});
test('provider pending is not approval and terminal outcomes are explicit',async()=>{
 for(const status of ['pending','expired','max_attempts_reached','canceled']){
  const p=createTwilioVerifyProvider({...config,fetcher:async()=>ok(payload(status))});
  assert.deepEqual(await p.check({reference,phone,code:'123456'}),{reference,phone,status});
 }
});
test('404, quota errors, timeout and invalid JSON fail closed without disclosing provider details',async()=>{
 for(const fetcher of [async()=>new Response('private error',{status:404}),async()=>new Response(apiKeySecret,{status:429}),async()=>{throw Error(apiKeySecret)},async()=>new Response('invalid JSON')]){
  const p=createTwilioVerifyProvider({...config,fetcher});
  await assert.rejects(p.check({reference,phone,code:'123456'}),{message:'Verification provider unavailable'});
 }
});
test('provider cannot be constructed for production and malformed input never sends a request',async()=>{
 let calls=0;const fetcher=async()=>{calls++;return ok(payload('pending'))};
 assert.throws(()=>createTwilioVerifyProvider({...config,environment:'production',fetcher}));
 assert.throws(()=>createTwilioVerifyProvider({...config,apiKeySid:'bad',fetcher}));
 const p=createTwilioVerifyProvider({...config,fetcher});
 await assert.rejects(p.start({phone:'4055550123'}));
 await assert.rejects(p.check({reference:'fake',phone,code:'123456'}));
 await assert.rejects(p.check({reference,phone,code:'bad'}));
 assert.equal(calls,0);
});
