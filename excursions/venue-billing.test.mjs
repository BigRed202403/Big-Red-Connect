import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {centralServiceDate,venueWeek,venueEmailHash,autoVenueSendWindow,approveVenuePayer,venueReceivable,VenueReceivableStore,venueBatch,venueIdempotencyKey} from './venue-billing.mjs';
import {createSquareVenueInvoices} from './square-venue-invoices.mjs';
const actor={role:'owner',id:'fixture-owner'},account={id:'test-venue',active:true},customerId='synthetic-customer',locationId='synthetic-location',merchantId='synthetic-merchant';
const start=Date.parse('2026-12-28T06:01:00Z'),complete=start+3600000;
function input(id='ride01',amount=2050,ms=start){
 const approval=approveVenuePayer({actor,booking:{id,status:'REQUESTED',pricing:{estimate:amount/100}},revision:1,account,requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:amount,now:ms-60000});
 return {actor,approval,before:{id,status:'PICKED_UP'},after:{id,status:'COMPLETED',canonical:{id,kind:'standard',status:'completed',payerKind:'venue',paymentStatus:'venue_balance_due',paidCents:0,fareCents:amount,finalFare:{totalCents:amount,surchargeCents:0}}},completionRevision:5,serviceStartMs:ms,completedAt:ms+3600000,financialEvidenceClear:true};
}
const periodStart='2026-12-28',close=Date.parse('2027-01-04T06:00:00Z');
function plan(...entries){return venueBatch({accountId:account.id,periodStart,receivables:entries.map(e=>venueReceivable(e))});}
function storage(){
 const db=new DatabaseSync(':memory:');
 return {db,sql:{exec(q,...args){let s=db.prepare(q);return {toArray:()=>s.columns().length?s.all(...args):[] ,...(!s.columns().length?{result:s.run(...args)}:{})}}},transactionSync(f){db.exec('BEGIN');try{const r=f();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
}
test('Central midnight, Monday rollover, DST spring and fall',()=>{
 assert.equal(centralServiceDate(start-120000),'2026-12-27');assert.equal(centralServiceDate(start),'2026-12-28');
 assert.deepEqual(venueWeek('2026-12-27'),{start:'2026-12-21',end:'2026-12-27',close:'2026-12-28'});
 assert.deepEqual(venueWeek('2027-01-01'),{start:'2026-12-28',end:'2027-01-03',close:'2027-01-04'});
 assert.equal(centralServiceDate(Date.parse('2026-03-08T05:59:59Z')),'2026-03-07');assert.equal(centralServiceDate(Date.parse('2026-03-08T06:00:00Z')),'2026-03-08');
 assert.equal(centralServiceDate(Date.parse('2026-11-01T04:59:59Z')),'2026-10-31');assert.equal(centralServiceDate(Date.parse('2026-11-01T05:00:00Z')),'2026-11-01');
 assert.throws(()=>venueWeek('2026-02-30'));
});
test('owner approval is explicit; no rider tender or unverified requester',()=>{
 const a={actor,booking:{id:'ride01',status:'REQUESTED',pricing:{estimate:20}},revision:1,account,requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:2000,now:start-1};
 for(const patch of [{actor:{role:'driver',id:'x'}},{requesterVerified:false},{sponsorshipConfirmed:false},{reviewedFareCents:1999},{account:{...account,active:false}},{booking:{...a.booking,metadata:{paymentPreference:'cash'}}}])assert.throws(()=>approveVenuePayer({...a,...patch}));
 assert.equal(approveVenuePayer(a).fareCents,2000);
});
test('only picked-up completed owner-reviewed ride with exact approved fare is receivable',()=>{
 const v=input();
 for(const patch of [{before:{...v.before,status:'ACCEPTED'}},{after:{...v.after,status:'CANCELLED'}},{actor:{role:'rider',id:'x'}},{financialEvidenceClear:false},{completionRevision:1},{after:{...v.after,canonical:{...v.after.canonical,paymentMethod:'cash'}}},{after:{...v.after,canonical:{...v.after.canonical,paidCents:1}}},{after:{...v.after,canonical:{...v.after.canonical,fareCents:2051}}}])assert.throws(()=>venueReceivable({...v,...patch}));
 const r=venueReceivable(v);assert.equal(r.fareCents,2050);assert.equal(r.serviceDate,'2026-12-28');
 const midnight=input('crossing',1500,Date.parse('2026-12-28T05:55:00Z'));assert.equal(venueReceivable(midnight).serviceDate,'2026-12-27');
});
test('same SQLite transaction rolls back completion journal; replay is immutable',()=>{
 const s=storage(),ledger=new VenueReceivableStore(s);ledger.initialize();
 assert.throws(()=>s.transactionSync(()=>{ledger.journal(input());throw Error('completion rollback')}));
 assert.equal(s.db.prepare('SELECT count(*) n FROM venue_receivables').get().n,0);
 assert.equal(s.transactionSync(()=>ledger.journal(input())).status,'unbilled');
 assert.equal(s.transactionSync(()=>ledger.journal(input())).replayed,true);
 assert.throws(()=>s.transactionSync(()=>ledger.journal(input('ride01',2100))));
});
test('weekly freeze skips empty week, blocks premature close and late additions',()=>{
 const s=storage(),ledger=new VenueReceivableStore(s);ledger.initialize();
 const cmd={actor,accountId:account.id,periodStart,now:close};assert.equal(ledger.freeze(cmd),null);
 s.transactionSync(()=>{ledger.journal(input());ledger.journal(input('ride02',500));});
 assert.throws(()=>ledger.freeze({...cmd,now:close-1}));assert.throws(()=>ledger.freeze({...cmd,actor:{role:'rider',id:'x'}}));
 const p=ledger.freeze(cmd);assert.equal(p.totalCents,2550);assert.equal(p.lines.length,2);
 assert.equal(s.transactionSync(()=>ledger.journal(input('late',650))).status,'review');
 assert.deepEqual(ledger.freeze(cmd),p);
});
test('stable scoped keys and duplicate lines rejected',async()=>{
 assert.throws(()=>plan(input(),input()));
 const a=await venueIdempotencyKey('line','ride01');assert.equal(a.length,45);assert.equal(a,await venueIdempotencyKey('line','ride01'));assert.notEqual(a,await venueIdempotencyKey('order','ride01'));
});
function mock(){
 let order,invoice,payments={},calls=[],dropCreate=false,email='billing@example.test';
 const response=x=>Response.json(x);
 const fetcher=async(url,options)=>{
  const p=new URL(url).pathname.slice(3),method=options.method,b=options.body?JSON.parse(options.body):null;calls.push({p,method,b});
  if(p==='/locations/'+locationId)return response({location:{id:locationId,currency:'USD',status:'ACTIVE',merchant_id:merchantId}});
  if(p==='/customers/'+customerId)return response({customer:{id:customerId,email_address:email}});
  if(p==='/orders/search')return response({orders:[]});
  if(p==='/invoices'&&method==='GET')return response({invoices:[]});
  const setOrder=lines=>{const line_items=lines.map(l=>({...l,total_money:l.base_price_money}));return {...order,line_items,total_money:{amount:line_items.reduce((n,l)=>n+l.base_price_money.amount,0),currency:'USD'}};};
  if(p==='/orders'&&method==='POST'){if(!order){order={...b.order,id:'order01',version:1};order=setOrder(order.line_items);}if(dropCreate){dropCreate=false;throw Error('lost response')}return response({order});}
  if(p==='/orders/order01'&&method==='PUT'){assert.equal(b.order.version,order.version);order=setOrder([...order.line_items,...b.order.line_items]);order.version++;return response({order});}
  if(p==='/orders/order01')return response({order});
  if(p==='/invoices'&&method==='POST'){if(!invoice){invoice={...b.invoice,primary_recipient:{...b.invoice.primary_recipient,email_address:email},id:'inv:fixture',status:'DRAFT',version:0,payment_requests:b.invoice.payment_requests.map(r=>({...r,computed_amount_money:order.total_money,total_completed_amount_money:{amount:0,currency:'USD'}}))};}return response({invoice});}
  if(p==='/invoices/inv%3Afixture/publish'){assert.equal(b.version,invoice.version);invoice={...invoice,status:'UNPAID',version:invoice.version+1};return response({invoice});}
  if(p==='/invoices/inv%3Afixture')return response({invoice});
  if(p.startsWith('/payments/'))return response({payment:payments[p.split('/').at(-1)]});
  throw Error('Unexpected path '+p);
 };
 return {fetcher,calls,setEmail:v=>email=v,order:()=>order,invoice:()=>invoice,mutateOrder:f=>f(order),mutateInvoice:f=>f(invoice),dropCreate:()=>dropCreate=true,payment:(id,n,refund=0)=>payments[id]={id,order_id:'order01',location_id:locationId,status:'COMPLETED',amount_money:{amount:n,currency:'USD'},total_money:{amount:n,currency:'USD'},refunded_money:{amount:refund,currency:'USD'}}};
}
const authorization={verified:true,accountId:account.id,customerId};
const acceptedPaymentMethods={card:true,square_gift_card:false,bank_account:false,buy_now_pay_later:false,cash_app_pay:true};
const terms={...authorization,frozen:true,termsConfirmed:true,deliveryMethod:'SHARE_MANUALLY',dueDate:'2027-01-04',acceptedPaymentMethods};
const config=m=>({accessToken:'synthetic-token',apiVersion:'2026-01-22',locationId,fetcher:m.fetcher});
test('production disabled; read-only permissions probe does not claim write scopes',async()=>{
 const m=mock(),square=createSquareVenueInvoices({...config(m),environment:'production'});
 assert.equal((await square.verifyAccount(customerId)).writeScopesVerified,false);
 assert.equal(m.calls.length,4);await assert.rejects(square.createOrder({plan:plan(input()),customerId,authorization}));assert.equal(m.calls.length,4);
});
test('mock order, retry, append, exact draft, no automatic publication or charge',async()=>{
 const m=mock(),s=createSquareVenueInvoices(config(m)),p=plan(input()),q=plan(input(),input('ride02',500));
 m.dropCreate();await assert.rejects(s.createOrder({plan:p,customerId,authorization}));
 const o=await s.createOrder({plan:p,customerId,authorization});assert.equal(o.id,'order01');assert.equal(m.calls[0].b.idempotency_key,m.calls[1].b.idempotency_key);
 const a={...authorization,invoiceLinked:false,frozen:false};
 const appended=await s.appendOrder({orderId:o.id,previousPlan:p,nextPlan:q,customerId,authorization:a});assert.equal(appended.total_money.amount,2550);
 await s.appendOrder({orderId:o.id,previousPlan:p,nextPlan:q,customerId,authorization:a});assert.equal(m.calls.filter(x=>x.method==='PUT').length,1);
 await assert.rejects(s.appendOrder({orderId:o.id,previousPlan:p,nextPlan:q,customerId,authorization:{...a,invoiceLinked:true}}));
 await assert.rejects(s.createDraft({plan:q,customerId,orderId:o.id,dueDate:terms.dueDate,authorization:{...terms,termsConfirmed:false}}));
 const d=await s.createDraft({plan:q,customerId,orderId:o.id,dueDate:terms.dueDate,authorization:terms});
 assert.equal(d.status,'DRAFT');assert.equal(d.payment_requests[0].automatic_payment_source,'NONE');assert.equal(d.store_payment_method_enabled,false);assert.equal(d.delivery_method,'SHARE_MANUALLY');
 assert.equal(m.calls.filter(x=>x.p.endsWith('/publish')).length,0);assert.ok(!JSON.stringify(m.calls).includes('ride01'));
});
test('provider mismatch rejected, publishing requires version-bound owner authorization, replay read-only',async()=>{
 const m=mock(),s=createSquareVenueInvoices(config(m)),p=plan(input()),o=await s.createOrder({plan:p,customerId,authorization});
 m.mutateOrder(v=>v.total_money.amount++);await assert.rejects(s.createDraft({plan:p,customerId,orderId:o.id,dueDate:terms.dueDate,authorization:terms}));m.mutateOrder(v=>v.total_money.amount--);
 const d=await s.createDraft({plan:p,customerId,orderId:o.id,dueDate:terms.dueDate,authorization:terms});
 const args={plan:p,customerId,orderId:o.id,invoiceId:d.id,dueDate:terms.dueDate,expectedVersion:d.version,approval:{...terms,actor,explicitPublish:true,invoiceId:d.id,invoiceVersion:d.version,totalCents:p.totalCents,periodStart}};
 await assert.rejects(s.publishReviewed({...args,approval:{...args.approval,actor:{role:'rider',id:'x'}}}));
 m.mutateInvoice(v=>v.payment_requests[0].automatic_payment_source='CARD_ON_FILE');await assert.rejects(s.publishReviewed(args));m.mutateInvoice(v=>v.payment_requests[0].automatic_payment_source='NONE');
 assert.equal((await s.publishReviewed(args)).status,'published');assert.equal((await s.publishReviewed(args)).status,'already_published');assert.equal(m.calls.filter(x=>x.p.endsWith('/publish')).length,1);
});
test('independent payment reconciliation refuses mismatch and flags refund for review',async()=>{
 const m=mock(),s=createSquareVenueInvoices(config(m)),p=plan(input()),o=await s.createOrder({plan:p,customerId,authorization}),d=await s.createDraft({plan:p,customerId,orderId:o.id,dueDate:terms.dueDate,authorization:terms});
 const args={plan:p,customerId,orderId:o.id,invoiceId:d.id,dueDate:terms.dueDate,paymentIds:['payment01'],merchantId,eventMerchantId:merchantId};
 m.payment('payment01',1000);m.mutateInvoice(v=>{v.status='PARTIALLY_PAID';v.payment_requests[0].total_completed_amount_money.amount=1000;});
 assert.equal((await s.reconcile(args)).status,'partial');assert.equal((await s.reconcile(args)).outstandingCents,1050);
 await assert.rejects(s.reconcile({...args,eventMerchantId:'foreign'}));await assert.rejects(s.reconcile({...args,paymentIds:['payment01','payment01']}));
 m.mutateInvoice(v=>v.payment_requests[0].total_completed_amount_money.amount=999);assert.equal((await s.reconcile(args)).status,'review');
 m.payment('payment01',2050);m.mutateInvoice(v=>{v.status='PAID';v.payment_requests[0].total_completed_amount_money.amount=2050;});assert.equal((await s.reconcile(args)).status,'paid');
 m.payment('payment01',2050,10);assert.equal((await s.reconcile(args)).status,'review');
});

test('manual sponsorship reference is unique, atomic and linked to completed venue receivable',()=>{
 const s=storage(),ledger=new VenueReceivableStore(s);ledger.initialize();
 const v=input(),ref='MANUAL-'+'a'.repeat(64);
 s.transactionSync(()=>ledger.recordApproval(v.approval,ref));
 assert.deepEqual(ledger.approval(v.approval.bookingId).approval,v.approval);
 assert.throws(()=>s.transactionSync(()=>ledger.recordApproval(input('ride02').approval,ref)));
 assert.throws(()=>s.transactionSync(()=>ledger.recordApproval(input('ride03').approval,'MANUAL-invalid')));
 assert.equal(ledger.approval('ride02'),null);assert.equal(ledger.approval('ride03'),null);
 s.transactionSync(()=>{ledger.markPickup(v.approval.bookingId,start);ledger.journal(v)});
 assert.equal(ledger.freeze({actor,accountId:account.id,periodStart,now:close}).totalCents,2050);
});


test('automatic email is restricted to exact Central Monday after 9 AM including DST',()=>{
 assert.equal(autoVenueSendWindow('2026-12-28',Date.parse('2027-01-04T14:59:59Z')),false);
 assert.equal(autoVenueSendWindow('2026-12-28',Date.parse('2027-01-04T15:00:00Z')),true);
 assert.equal(autoVenueSendWindow('2026-12-28',Date.parse('2027-01-05T06:00:00Z')),false);
 assert.equal(autoVenueSendWindow('2026-03-02',Date.parse('2026-03-09T14:00:00Z')),true);
});
test('Square email draft and auto publish verify customer and snapshot, never charge and never resend',async()=>{
 const m=mock(),s=createSquareVenueInvoices({...config(m),autoEmailAccount:account.id}),p=plan(input()),o=await s.createOrder({plan:p,customerId,authorization});
 const hash=await venueEmailHash('Billing@example.test'),emailTerms={...terms,deliveryMethod:'EMAIL',recipientEmailHash:hash};
 m.setEmail('wrong@example.test');await assert.rejects(s.createDraft({plan:p,customerId,orderId:o.id,dueDate:terms.dueDate,authorization:emailTerms}));
 assert.equal(m.calls.filter(x=>x.p==='/invoices'&&x.method==='POST').length,0);
 m.setEmail('billing@example.test');const d=await s.createDraft({plan:p,customerId,orderId:o.id,dueDate:terms.dueDate,authorization:emailTerms});
 assert.equal(d.delivery_method,'EMAIL');assert.equal(d.payment_requests[0].automatic_payment_source,'NONE');assert.equal(d.store_payment_method_enabled,false);
 const args={plan:p,customerId,orderId:o.id,invoiceId:d.id,dueDate:terms.dueDate,expectedVersion:d.version,approval:{...emailTerms,actor,automaticWeeklyEmail:true,invoiceId:d.id,invoiceVersion:d.version,totalCents:p.totalCents,periodStart}};
 m.mutateInvoice(v=>v.primary_recipient.email_address='wrong@example.test');await assert.rejects(s.publishReviewed(args));m.mutateInvoice(v=>v.primary_recipient.email_address='billing@example.test');
 m.setEmail('wrong@example.test');await assert.rejects(s.publishReviewed(args));m.setEmail('billing@example.test');
 assert.equal((await s.publishReviewed(args)).status,'published');assert.equal((await s.publishReviewed(args)).status,'already_published');
 assert.equal(m.calls.filter(x=>x.p.endsWith('/publish')).length,1);
 assert.ok(!m.calls.some(x=>x.method==='POST'&&x.p.startsWith('/payments')));
 const r=await s.reconcile({plan:p,customerId,orderId:o.id,invoiceId:d.id,dueDate:terms.dueDate,paymentIds:[],merchantId,eventMerchantId:merchantId,deliveryMethod:'EMAIL',recipientEmailHash:hash});assert.equal(r.status,'outstanding');
});
