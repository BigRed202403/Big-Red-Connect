import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {VenueReceivableStore} from './venue-billing.mjs';
import {VenueInvoiceOutbox} from './venue-invoice-outbox.mjs';
const actor={role:'owner',id:'fixture-owner'},accountId='fixture-venue',periodStart='2026-12-28',customerId='fixture-customer',start=Date.parse('2026-12-28T06:01:00Z'),close=Date.parse('2027-01-04T06:00:00Z'),terms={termsConfirmed:true,deliveryMethod:'SHARE_MANUALLY',dueDate:'2027-01-04',acceptedPaymentMethods:{card:true,square_gift_card:false,bank_account:false,buy_now_pay_later:false,cash_app_pay:true}};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());let time=start;
 const storage={sql:{exec(q,...a){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...a)};stmt.run(...a);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN');try{let r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const ledger=new VenueReceivableStore(storage);ledger.initialize();
 const add=(bookingId,amount)=>storage.transactionSync(()=>ledger.journal({actor,approval:{bookingId,accountId,approvedRevision:1,fareCents:amount,approvedAt:start-1},before:{id:bookingId,status:'PICKED_UP'},after:{id:bookingId,status:'COMPLETED',canonical:{id:bookingId,kind:'standard',status:'completed',payerKind:'venue',paymentStatus:'venue_balance_due',paidCents:0,fareCents:amount,finalFare:{totalCents:amount,surchargeCents:0}}},completionRevision:3,serviceStartMs:start,completedAt:start+100,financialEvidenceClear:true}));
 let calls=[],failFirst=false;
 const provider={createOrder:async p=>{calls.push(['create',p]);if(failFirst){failFirst=false;throw Error('lost')};return {id:'fixture-order'}},appendOrder:async p=>{calls.push(['append',p]);return {id:'fixture-order'}},createDraft:async p=>{calls.push(['draft',p]);if(failFirst){failFirst=false;throw Error('lost')};return {id:'fixture-invoice',status:'DRAFT',version:0}}};
 const make=()=>new VenueInvoiceOutbox({storage,receivables:ledger,provider,clock:()=>time});
 return {db,add,calls,make,setTime:v=>time=v,fail:()=>failFirst=true};
}
test('persistent exact outbox retries lost create and appends only new completed rides',async t=>{
 const f=fixture(t),args={actor,accountId,customerId,periodStart},c=f.make();
 assert.equal((await c.sync(args)).status,'empty');f.add('ride01',1000);f.fail();assert.equal((await c.sync(args)).status,'review_pending');
 assert.equal(c.read(actor,accountId,periodStart).pendingSync,true);f.add('ride02',2000);
 const restored=f.make();assert.equal((await restored.sync(args)).status,'order_open');assert.deepEqual(f.calls[0],f.calls[1]);
 assert.equal((await restored.sync(args)).status,'order_open');assert.equal(f.calls[2][0],'append');assert.equal(f.calls[2][1].nextPlan.totalCents,3000);
});
test('close requires complete order and terms; lost draft replay; late ride never appended',async t=>{
 const f=fixture(t),args={actor,accountId,customerId,periodStart},c=f.make();f.add('ride01',1000);
 await assert.rejects(c.sync({...args,close:true,terms}));assert.equal((await c.sync(args)).status,'order_open');
 f.setTime(close);assert.equal((await c.sync({...args,close:true})).status,'terms_pending');
 f.fail();assert.equal((await c.sync({...args,close:true,terms})).status,'review_pending');assert.equal(f.add('late',500).status,'review');
 const restored=f.make();assert.equal((await restored.sync({...args,close:true,terms})).status,'draft');assert.deepEqual(f.calls[1],f.calls[2]);
 assert.equal((await restored.sync({...args,close:true,terms})).status,'draft');assert.equal(f.calls.length,3);
});
test('aged unknown provider submission is review, not new order',async t=>{
 const f=fixture(t),args={actor,accountId,customerId,periodStart},c=f.make();f.add('ride01',1000);f.fail();await c.sync(args);
 f.setTime(start+31*60000);assert.equal((await f.make().sync(args)).status,'review');assert.equal(f.calls.length,1);
});
