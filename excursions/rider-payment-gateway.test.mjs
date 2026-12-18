import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiderPaymentGateway} from './rider-payment-gateway.mjs';
import {CONSENT_VERSION} from './payment-consent.mjs';
const body={bookingId:'a',sourceToken:'test-token',consentVersion:CONSENT_VERSION,explicitConsent:true};
const context={riderId:'r',booking:{id:'a',status:'awaiting_payment',driverApproved:true,holdExpiresMs:200,paidCents:0}};
const req=(payload=body,method='POST')=>new Request('https://sandbox.example/internal/excursions/reservation-payment',{method,headers:{'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(payload)}:{})});
function make(overrides={}){
 let calls=[];
 const gateway=createRiderPaymentGateway({authorizeRequest:async()=>({id:'r',role:'rider'}),loadContext:async()=>context,submitReservation:async input=>{calls.push(input);return {confirmed:true}},now:()=>100,...overrides});
 return {gateway,calls};
}
test('authorized reservation submits only allowlisted input',async()=>{
 const {gateway,calls}=make();
 const res=await gateway(req({...body,amountCents:1,riderId:'other',verified:true,customerId:'fake'}));
 assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,confirmed:true});
 assert.deepEqual(calls,[{...body,riderId:'r'}]);assert.equal(res.headers.get('Cache-Control'),'no-store');
});
test('unauthenticated requests and wrong rider ownership cannot submit',async()=>{
 for(const actor of [null,{id:'r',role:'driver'},{id:'other',role:'rider'}]){
  const {gateway,calls}=make({authorizeRequest:async()=>actor});
  assert.equal((await gateway(req())).status,actor?.role==='rider'?404:401);assert.equal(calls.length,0);
 }
});
test('expired, paid, cancelled or unapproved reservations cannot submit',async()=>{
 for(const patch of [{holdExpiresMs:100},{paidCents:6000},{status:'cancelled'},{driverApproved:false},{kind:'standard'}]){
  const {gateway,calls}=make({loadContext:async()=>({...context,booking:{...context.booking,...patch}})});
  assert.equal((await gateway(req())).status,409);assert.equal(calls.length,0);
 }
});
test('missing consent, incorrect terms and oversized requests fail closed',async()=>{
 const {gateway,calls}=make();
 for(const patch of [{explicitConsent:false},{consentVersion:'old'},{sourceToken:''}])assert.equal((await gateway(req({...body,...patch}))).status,400);
 assert.equal((await gateway(req({...body,extra:'x'.repeat(9000)}))).status,413);
 assert.equal((await gateway(req(body,'GET'))).status,405);assert.equal(calls.length,0);
});
test('uncertain payment returns no provider secrets and does not claim confirmation',async()=>{
 const {gateway}=make({submitReservation:async()=>{throw Error('secret-provider-message')}});
 const res=await gateway(req());assert.equal(res.status,503);
 const result=await res.json();assert.equal(result.confirmed,false);assert.ok(!JSON.stringify(result).includes('secret-provider-message'));
});
test('unconfirmed payment stays pending instead of falsely confirming reservation',async()=>{
 const {gateway}=make({submitReservation:async()=>({confirmed:false})});
 const res=await gateway(req());assert.equal(res.status,202);assert.equal((await res.json()).confirmed,false);
});
