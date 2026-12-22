import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {createRiderSessions} from './rider-session.mjs';
import {createSecureRiderHost} from './secure-rider-host.mjs';
const origin='https://test.example';
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const c=new BookingCoordinator({storage}),m=new Map();let now=1000;
 const sessions=createRiderSessions({origin,now:()=>now,ttlMs:2000,store:{async create(k,v){m.set(k,v)},async get(k){return m.get(k)},async delete(k){m.delete(k)}},consumeVerifiedProof:async p=>({riderId:p})});
 const a=(await sessions.issue('alice')).setCookie.split(';')[0],b=(await sessions.issue('bob')).setCookie.split(';')[0];
 const command={id:'ride',commandId:'create',action:'request',expectedRevision:0,input:{pickupMs:6000000,durationMinutes:60,passengers:1,itinerary:{type:'destination',pickup:'A',dropoff:'B',description:'Tour'}}};
 assert.equal(c.executeForRider(command,{id:'alice',role:'rider'},now).ok,true);
 assert.equal(c.execute({...command,id:'legacy',commandId:'legacy'},now).ok,true);
 const host=createSecureRiderHost({sessions,origin});let calls=0;
 const env={EXCURSION_RIDER_ENABLED:'true',RESERVATION_LOCK:{getByName(){return {fetch(u,o){calls++;return c.fetch(new Request(u,o))}}}}};
 const req=(cookie,id='ride',method='GET',url=origin+'/secure-rider/payment?id='+id)=>new Request(url,{method,headers:{...(cookie?{Cookie:cookie}:{}),'X-Rider-Id':'alice','X-Role':'rider'}});
 return {host,env,a,b,req,c,calls:()=>calls,expire:()=>now=3000};
}
test('secure host reads only authenticated owned booking through actual coordinator',async t=>{
 const f=await fixture(t);const r=await f.host(f.req(f.a),f.env);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');const v=await r.json();assert.equal(v.bookingId,'ride');assert.equal(Object.hasOwn(v,'riderId'),false);assert.equal((await f.host(f.req(f.b),f.env)).status,404);assert.equal((await f.host(f.req(f.a,'legacy'),f.env)).status,404);
});
test('secure host rejects forged identity, expired session, disabled feature and alternate origin',async t=>{
 const f=await fixture(t);assert.equal((await f.host(f.req(null),f.env)).status,401);assert.equal((await f.host(f.req(f.a),{...f.env,EXCURSION_RIDER_ENABLED:'false'})).status,404);assert.equal((await f.host(f.req(f.a,'ride','GET','https://evil.example/secure-rider/payment?id=ride'),f.env)).status,404);assert.equal((await f.host(f.req(f.a,'ride','POST'),f.env)).status,405);f.expire();assert.equal((await f.host(f.req(f.a),f.env)).status,401);assert.equal(f.calls(),0);
});

test('production receipt host passes only safe shared payment metadata',async()=>{
 const v={bookingId:'owned',revision:1,rideKind:'standard',status:'reservation_due',paymentMethod:'mixed',finalFareCents:null,receivedCents:400,refundedCents:0,balanceDueCents:0,reservationDueCents:600,refundDueCents:0,receiptAvailable:false,sharedCheckoutAvailable:true,reservationPaidCents:400,tipCents:0,reference:'private'};
 const host=createSecureRiderHost({origin,sessions:{authenticate:async()=>({role:'rider',id:'alice'})}});
 const env={EXCURSION_RIDER_ENABLED:'true',RESERVATION_LOCK:{getByName:()=>({fetch:async()=>Response.json(v)})}};
 const result=await(await host(new Request(origin+'/secure-rider/payment?id=owned'),env)).json();assert.equal(result.sharedCheckoutAvailable,true);assert.equal(result.reservationPaidCents,400);assert.equal(result.reference,undefined);
});

test('secure receipt forwards only approved alternate projection, never private approval metadata',async()=>{
 const p={state:'approved',purpose:'balance',method:'venmo',amountCents:1000,expiresMs:60000,revision:2,url:'https://venmo.com/u/BigRedConnect',approvedBy:'private'};
 const v={bookingId:'owned',revision:2,rideKind:'standard',status:'balance_due',paymentMethod:null,finalFareCents:1000,receivedCents:0,refundedCents:0,balanceDueCents:1000,reservationDueCents:0,refundDueCents:0,receiptAvailable:false,sharedCheckoutAvailable:false,alternatePayment:p};
 const host=createSecureRiderHost({origin,sessions:{authenticate:async()=>({role:'rider',id:'alice'})}});
 const env={EXCURSION_RIDER_ENABLED:'true',RESERVATION_LOCK:{getByName:()=>({fetch:async()=>Response.json(v)})}};
 const req=()=>new Request(origin+'/secure-rider/payment?id=owned');
 const a=await(await host(req(),env)).json();assert.equal(a.alternatePayment.url,p.url);assert.equal(a.alternatePayment.approvedBy,undefined);
 p.state='review_required';const b=await(await host(req(),env)).json();assert.equal(b.alternatePayment.url,undefined);
});
