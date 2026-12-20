import test from 'node:test';import assert from 'node:assert/strict';import {createStandardRiderPaymentClient} from './standard-rider-payment-client.mjs';
test('rider checkout only sends booking ID/action and validates the returned Square URL',async()=>{
 const calls=[];let unsafe=false;
 const c=createStandardRiderPaymentClient({fetcher:async(url,o)=>{calls.push([url,o.body?JSON.parse(o.body):null]);return Response.json(o.method?{status:'created',url:unsafe?'https://evil.example/u/test':'https://square.link/u/test'}:{bookingId:'a',rideKind:'standard',receiptAvailable:true})}});
 assert.equal((await c.receipt('a')).receiptAvailable,true);
 assert.equal((await c.checkout('a','open')).url,'https://square.link/u/test');
 assert.deepEqual(calls,[['/secure-rider/payment?id=a',null],['/secure-rider/standard-payment/checkout',{bookingId:'a',action:'open'}]]);
 unsafe=true;await assert.rejects(c.checkout('a','open'));await assert.rejects(c.checkout('a','recover'));
});
