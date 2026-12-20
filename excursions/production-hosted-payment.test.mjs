import test from 'node:test';import assert from 'node:assert/strict';import {runOwnedHostedPayment,createOwnedHostedPaymentHost} from './production-hosted-payment.mjs';
const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_RIDER_ENABLED:'true',EXCURSION_LIVE_PAYMENT_ENABLED:'true',EXCURSION_LIVE_PAYMENTS_READY:'true',EXCURSION_SHARED_DISPATCH_READY:'true'},origin='https://example.test',actor={id:'rider-a',role:'rider'},input={bookingId:'excursion-a',purpose:'reservation',action:'open'};
test('live provider adapter never constructed with disabled gate or missing ownership',async()=>{
 const args={env,coordinator:{readOwnedContext:()=>null},actor,...input,squareFactory:()=>assert.fail('provider must not be accessed')};
 assert.deepEqual(await runOwnedHostedPayment(args),{status:'unavailable'});
 assert.deepEqual(await runOwnedHostedPayment({...args,env:{...env,EXCURSION_LIVE_PAYMENT_ENABLED:'false'},coordinator:{readOwnedContext:()=>assert.fail()}}),{status:'unavailable'});
});
test('host rejects cross-site, invalid amount and unsafe provider redirect',async()=>{
 let output={status:'created',url:'https://square.link/u/test'},calls=0;
 const host=createOwnedHostedPaymentHost({origin,sessions:{authenticate:async()=>actor},dispatch:async(a,b)=>{calls++;assert.deepEqual(a,actor);assert.deepEqual(b,input);return output}});
 const req=(b=input,o=origin)=>new Request(origin+'/secure-rider/excursions/payment',{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify(b)});
 assert.equal((await host(req(input,'https://untrusted.test'),env)).status,403);
 assert.equal((await host(req({...input,amountCents:1}),env)).status,400);
 assert.deepEqual(await (await host(req(),env)).json(),output);
 output={status:'created',url:'https://untrusted.test/u/test'};assert.equal((await host(req(),env)).status,503);assert.equal(calls,2);
});
