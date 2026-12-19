import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {HostedCheckoutIntents} from './hosted-checkout-intents.mjs';
import {runHostedBalance} from './staging-hosted-balance.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
const actor={role:'owner',id:'owner@example.test'},ctx={id:DRIVER_LOCK_KEY};
const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_SQUARE_BALANCE_ENABLED:'true',EXCURSION_OWNER_EMAIL:actor.id,RESERVATION_LOCK:{idFromName:n=>n}};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT\\b/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const ledger=new HostedCheckoutIntents(storage,{purpose:'balance'});
 const intent={bookingId:'booking',bookingReference:'balance-reference',idempotencyKey:'balance-key',purpose:'balance',amountCents:6000,authorized:true};
 const checkout={linkId:'link',orderId:'order',locationId:'location',url:'https://sandbox.square.link/u/test'};
 let creates=0,settlements=0,eligible=true,paid=false,lose=false,amount=6000;
 const coordinator={hostedBalance:ledger,async beginHostedBalance(){if(!eligible)throw Error('ineligible');return ledger.prepare(intent).intent},finalizeHostedBalance({bookingId,paymentReference}){assert.equal(ledger.get(bookingId).paymentReference,paymentReference);settlements++;return {ok:true,booking:{status:'completed'}}}};
 const square={async createBalanceLink(i){assert.equal(i.amountCents,6000);creates++;if(lose)throw Error('lost');return checkout},async recoverBalanceLink(){return checkout},async inspectBalance(){return paid?{status:'paid',payment:{verified:true,method:'square',reference:'payment',amountCents:amount,orderId:'order',linkId:'link',locationId:'location'}}:{status:'unpaid_or_pending'}}};
 return {ledger,run:(action,patch={})=>runHostedBalance({env,ctx,actor,coordinator,bookingId:'booking',action,square,...patch}),counts:()=>({creates,settlements}),disable:()=>eligible=false,pay:(v=6000)=>{paid=true;amount=v},lose:()=>lose=true};
}
test('balance link uses authoritative amount, one creation, verified receipt only',async t=>{const f=fixture(t);assert.equal((await f.run('create')).status,'created');assert.equal((await f.run('create')).status,'created');assert.equal(f.counts().creates,1);assert.equal((await f.run('reconcile')).status,'review_required');f.pay(5999);assert.equal((await f.run('reconcile')).status,'review_required');assert.equal(f.counts().settlements,0);f.pay();assert.deepEqual(await f.run('reconcile'),{status:'settled'});assert.equal(f.ledger.get('booking').state,'verified');assert.equal((await f.run('create')).status,'review_required')});
test('ambiguous creation recovered without second POST',async t=>{const f=fixture(t);f.lose();assert.equal((await f.run('create')).status,'review_required');assert.equal((await f.run('create')).status,'review_required');assert.equal((await f.run('recover')).status,'created');assert.equal(f.counts().creates,1)});
test('ineligible booking never calls provider',async t=>{const f=fixture(t);f.disable();assert.equal((await f.run('create')).status,'review_required');assert.equal(f.counts().creates,0)});
test('owner, canonical coordinator, separate staging gate required',async t=>{const f=fixture(t);for(const patch of [{actor:{role:'rider',id:actor.id}},{env:{...env,EXCURSION_ENVIRONMENT:'production'}},{env:{...env,EXCURSION_SQUARE_BALANCE_ENABLED:'false'}},{env:{...env,EXCURSION_RIDER_ENABLED:'true'}},{ctx:{id:'other'}},{action:'close'}])await assert.rejects(f.run('create',patch));assert.equal(f.counts().creates,0)});
