import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiderPaymentStatusGateway} from './rider-payment-status-gateway.mjs';
const view={bookingId:'ride-1',revision:4,rideKind:'standard',status:'paid',paymentMethod:'cash',finalFareCents:1200,receivedCents:1200,refundedCents:0,balanceDueCents:0,reservationDueCents:0,refundDueCents:0,receiptAvailable:true};
const req=(q='?id=ride-1',method='GET')=>new Request('https://example.invalid/internal/rider/payment'+q,{method,headers:{'X-Role':'rider','X-User-Id':'owner'}});
function setup({actor={id:'owner',role:'rider'},owner='owner',response=()=>Response.json({...view,providerReference:'private',confirmedBy:'private'}),contextError=false}={}){
 const calls=[],reads=[];
 const gateway=createRiderPaymentStatusGateway({authenticate:async()=>actor,loadContext:async id=>{reads.push(id);if(contextError)throw Error('private');return {booking:{id},riderId:owner}}});
 const env={RESERVATION_LOCK:{getByName(name){assert.equal(name,'BIG_RED');return {fetch(r){calls.push(r);return response()}}}}};
 return {gateway,env,calls,reads};
}
test('rider payment status requires trusted identity and ownership before financial read',async()=>{
 for(const actor of [null,{id:'owner',role:'driver'},{id:'owner',role:'admin'},{id:'',role:'rider'}]){
  const s=setup({actor});assert.equal((await s.gateway(req(),s.env)).status,401);assert.equal(s.reads.length,0);assert.equal(s.calls.length,0);
 }
 const s=setup({owner:'other'});assert.equal((await s.gateway(req(),s.env)).status,404);assert.equal(s.calls.length,0);
});
test('rider receives only own allowlisted receipt and no cache',async()=>{
 const s=setup(),res=await s.gateway(req(),s.env);
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');assert.deepEqual(await res.json(),view);
 assert.equal(s.calls.length,1);assert.equal(s.calls[0].url,'https://coordinator.internal/rider-payment?id=ride-1');assert.equal(s.calls[0].headers.get('X-User-Id'),null);
});
test('rider payment status rejects mutations and ambiguous parameters',async()=>{
 const s=setup();
 for(const method of ['POST','PUT','DELETE'])assert.equal((await s.gateway(req('?id=ride-1',method),s.env)).status,405);
 for(const q of ['','?id=','?id=ride-1&id=other','?id=ride-1&owner=owner'])assert.equal((await s.gateway(req(q),s.env)).status,400);
 assert.equal(s.reads.length,0);assert.equal(s.calls.length,0);
});
test('rider status fails closed on unavailable or mismatched private records',async()=>{
 for(const response of [()=>Response.json({...view,bookingId:'other'}),()=>Response.json({bookingId:'ride-1'}),()=>new Response('private error',{status:500})]){
  const s=setup({response}),res=await s.gateway(req(),s.env);assert.equal(res.status,503);assert.deepEqual(await res.json(),{error:'service unavailable'});
 }
 const s=setup({contextError:true});assert.equal((await s.gateway(req(),s.env)).status,503);assert.equal(s.calls.length,0);
 const missing=setup({response:()=>new Response(null,{status:404})});assert.equal((await missing.gateway(req(),missing.env)).status,404);
});
test('review status cannot be mistaken for an available receipt',async()=>{
 const pending={...view,status:'review_required',receiptAvailable:false,finalFareCents:null,receivedCents:null,refundedCents:null,balanceDueCents:null,reservationDueCents:null,refundDueCents:null};
 const s=setup({response:()=>Response.json(pending)});assert.deepEqual(await (await s.gateway(req(),s.env)).json(),pending);
});
