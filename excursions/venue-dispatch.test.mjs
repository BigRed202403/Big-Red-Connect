import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {VenueInvoiceOutbox} from './venue-invoice-outbox.mjs';
import {assertCollectiblePaymentReference} from './legacy-payment-reference-guard.mjs';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {readDriverPayment,readRiderPayment} from './financial-reconciliation.mjs';
import {readCoordinatorPaymentHistory} from './coordinator-payment-history.mjs';
const now=Date.parse('2026-12-28T06:00:00Z'),minute=60000,actor={role:'owner',id:'owner@example.test'};
const sponsor={accountId:'fixture-venue',requesterVerified:true,sponsorshipConfirmed:true,reviewedFareCents:2050};
function fixture(t,enabled=true){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_STANDARD_SETTLEMENT_ENABLED:'true',EXCURSION_VENUE_BILLING_ENABLED:enabled?'true':'false',EXCURSION_VENUE_ACCOUNTS:JSON.stringify({'fixture-venue':{active:true,customerId:'synthetic'}})};
 const c=new BookingCoordinator({storage},env),id='fixture-ride',booking={id,type:'ASAP',source:'MANUAL',status:'REQUESTED',createdAt:new Date(now).toISOString(),updatedAt:new Date(now).toISOString(),rider:{riderId:null,name:'Synthetic rider',phone:'4055550100'},pricing:{estimate:20.5},metrics:{minutes:20},metadata:{verifiedPositioningMinutes:10}};
 assert.equal(c.createManualStandard(actor,null,'a'.repeat(64),booking).status,'requested');
 const transition=(status,rev,at,more={},a=actor)=>c.transitionDriverStandard(a,{id,status,expectedRevision:rev,commandId:'transition-'+rev,...more},at);
 const window={startMs:now+minute,endMs:now+90*minute,bufferMs:5*minute};
 return {c,db,id,transition,window,env};
}
test('sponsored ride is owner-approved, completed atomically, never rider collectible',async t=>{
 const {c,db,id,transition,window}=fixture(t);
 const counts=()=>db.prepare('SELECT count(*) n FROM venue_receivables').get().n;
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor})).status,'updated');
 assert.equal(counts(),0);assert.equal((await transition('COMPLETED',2,now+20*minute)).status,'conflict');
 assert.equal((await transition('PICKED_UP',2,now+10*minute)).status,'updated');assert.equal(counts(),0);
 assert.equal((await transition('COMPLETED',3,now+30*minute,{}, {role:'driver',id:'driver'})).status,'conflict');
 db.exec("CREATE TRIGGER fail_venue BEFORE INSERT ON venue_receivables BEGIN SELECT RAISE(ABORT,'injected'); END");
 await assert.rejects(transition('COMPLETED',3,now+30*minute));
 assert.equal(c.readDriverStandard(actor,id).booking.status,'PICKED_UP');assert.equal(counts(),0);
 db.exec('DROP TRIGGER fail_venue');
 const done=await transition('COMPLETED',3,now+30*minute);assert.equal(done.status,'updated');
 assert.deepEqual(await transition('COMPLETED',3,now+30*minute),done);assert.equal(counts(),1);
 const row=JSON.parse(db.prepare('SELECT record FROM venue_receivables').get().record);
 assert.equal(row.fareCents,2050);assert.equal(row.serviceDate,'2026-12-28');
 const b=JSON.parse(db.prepare('SELECT record FROM booking_state WHERE id=?').get(id).record);
 assert.equal(b.paymentStatus,'venue_balance_due');assert.equal(b.paymentMethod,undefined);assert.equal(b.paidCents,0);
 assert.equal(readCoordinatorPaymentHistory(c.sql,id,now+30*minute).collectibleCents,0);
 assert.equal(c.standardHistoryNeedsReview(id,now+30*minute),false);
 assert.equal(readDriverPayment(c.sql,id).status,'venue_balance_due');assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,2050);
 const rider=readRiderPayment(c.sql,id);assert.equal(rider.balanceDueCents,0);assert.equal(rider.receiptAvailable,false);assert.equal(JSON.stringify(rider).includes('fixture-venue'),false);
 assert.equal(db.prepare('SELECT count(*) n FROM payment_references').get().n,0);
});
test('gate, nonowner, unresolved sponsor and ordinary tender keep fail-closed',async t=>{
 const disabled=fixture(t,false);assert.equal((await disabled.transition('ACCEPTED',1,now,{window:disabled.window,sponsor})).status,'conflict');
 const {transition,window,db}=fixture(t);
 for(const s of [{...sponsor,requesterVerified:false},{...sponsor,accountId:'unknown'},{...sponsor,reviewedFareCents:1}])assert.equal((await transition('ACCEPTED',1,now,{window,sponsor:s})).status,'conflict');
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor,paymentMethod:'cash'})).status,'conflict');
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor},{role:'driver',id:'driver'})).status,'conflict');
 assert.equal((await transition('ACCEPTED',1,now,{window,paymentMethod:'cash'})).status,'updated');
 assert.equal(db.prepare('SELECT count(*) n FROM venue_payer_approvals').get().n,0);
});
test('cancellation never bills, and past accepted ride cannot silently change payer',async t=>{
 const {transition,window,c,db,id}=fixture(t);
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor})).status,'updated');
 assert.equal((await transition('ACCEPTED',2,now,{window,sponsor})).status,'conflict');
 assert.equal((await transition('CANCELLED',2,now+minute)).status,'updated');
 assert.equal(db.prepare('SELECT count(*) n FROM venue_receivables').get().n,0);
 assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,0);
});

test('owner approval through weekly draft, explicit publish, event dedup, full allocation, and refund review',async t=>{
 const {c,db,id,transition,window}=fixture(t),accountId=sponsor.accountId,customerId='fixture-customer',periodStart='2026-12-28';
 const inquiryId='ACsynthetic1';
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor:{...sponsor,inquiryId}})).status,'updated');
 assert.equal(db.prepare('SELECT booking_id FROM venue_inquiry_links WHERE inquiry_id=?').get(inquiryId).booking_id,id);
 await transition('PICKED_UP',2,now+minute);await transition('COMPLETED',3,now+30*minute);
 let state='partial',calls=0;
 const provider={createOrder:async()=>({id:'fixture-order'}),appendOrder:async()=>{throw Error()},createDraft:async()=>({id:'fixture-invoice',status:'DRAFT',version:0}),publishReviewed:async()=>({status:'published',invoiceId:'fixture-invoice',version:1}),reconcile:async()=>{calls++;return {status:state,totalCents:2050,paidCents:state==='partial'?1000:2050,refundedCents:state==='review'?50:0,outstandingCents:state==='partial'?1050:state==='review'?50:0,references:[{id:'fixture-payment'}]}}};
 const outbox=new VenueInvoiceOutbox({storage:c.storage,receivables:c.venueReceivables,provider,clock:()=>Date.parse('2027-01-04T06:00:00Z')});
 const args={actor,accountId,customerId,periodStart},terms={termsConfirmed:true,deliveryMethod:'SHARE_MANUALLY',dueDate:'2027-01-04',acceptedPaymentMethods:{card:true,square_gift_card:false,bank_account:false,buy_now_pay_later:false,cash_app_pay:true}};
 assert.equal((await outbox.sync({...args,close:true,terms})).status,'draft');
 await assert.rejects(outbox.publish({...args,invoiceId:'fixture-invoice',expectedVersion:0,totalCents:2050,explicitPublish:false}));
 assert.equal((await outbox.publish({...args,invoiceId:'fixture-invoice',expectedVersion:0,totalCents:2050,explicitPublish:true})).status,'outstanding');
 const event={actor,event:{id:'evt1',invoiceId:'fixture-invoice',merchantId:'merchant'},accountFor:()=>({customerId}),merchantFor:async()=>'merchant'};
 assert.equal((await outbox.handleEvent(event)).status,'partial');assert.equal((await outbox.handleEvent(event)).status,'duplicate');assert.equal(calls,1);
 assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,2050);
 assert.throws(()=>assertCollectiblePaymentReference(c.sql,'fixture-payment'),/requires reconciliation/);
 state='paid';assert.equal((await outbox.handleEvent({...event,event:{...event.event,id:'evt2'}})).status,'paid');
 assert.equal(readDriverPayment(c.sql,id).status,'venue_paid');assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,0);
 assert.equal(readRiderPayment(c.sql,id).receiptAvailable,false);
 state='review';assert.equal((await outbox.handleEvent({...event,event:{...event.event,id:'evt3'}})).status,'review');
 assert.equal(readDriverPayment(c.sql,id).status,'venue_review');assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,2050);
});

test('private managed-account authorization reaches existing atomic payer approval without static account map',async t=>{
 const {c,db,id,window}=fixture(t,false);
 const command={id,status:'ACCEPTED',expectedRevision:1,commandId:'managed-approval',window,sponsor:{...sponsor,accountId:'managed'}};
 assert.equal((await c.transitionDriverStandard(actor,command,now)).status,'conflict');
 assert.equal((await c.transitionDriverStandard(actor,command,now,{id:'different',active:true})).status,'conflict');
 assert.equal((await c.transitionDriverStandard(actor,command,now,{id:'managed',active:true})).status,'updated');
 assert.equal(JSON.parse(db.prepare('SELECT approval FROM venue_payer_approvals WHERE booking_id=?').get(id).approval).accountId,'managed');
});

test('owner sponsored itinerary correction preserves the approved fare and settled journal',async t=>{
 const {c,db,id,transition,window}=fixture(t);
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor})).status,'updated');
 const edit=(rev,commandId,changes,at,slot)=>c.standardRiders.editDriver(actor,{id,expectedRevision:rev,commandId,changes,window:slot},at);
 assert.equal(edit(2,'bad-fare',{dropoff:{address:'B'},pricing:{estimate:22}},now,window).status,'conflict');
 assert.equal(edit(2,'correct-route',{dropoff:{address:'B'},pricing:{estimate:20.5}},now,window).status,'updated');
 assert.equal((await transition('PICKED_UP',3,now+10*minute)).status,'updated');
 assert.equal((await transition('COMPLETED',4,now+30*minute)).status,'updated');
 const journal=db.prepare('SELECT record FROM venue_receivables').get().record;
 assert.equal(edit(5,'historical-route',{dropoff:{address:'Corrected B'}},now+31*minute).status,'updated');
 assert.equal(db.prepare('SELECT record FROM venue_receivables').get().record,journal);
 assert.equal(c.readDriverStandard(actor,id).booking.venueBilling.approvedFareCents,2050);
});

test('pending sponsored fare correction requires a fresh sponsor review; pre-pickup status correction retains approval',async t=>{
 const {c,db,id,transition,window}=fixture(t);
 const edit=(rev,commandId,terms)=>c.standardRiders.editDriver(actor,{id,expectedRevision:rev,commandId,changes:{terms}},now);
 assert.equal(edit(1,'correct-fare',{fareCents:2200}).status,'updated');
 assert.equal((await transition('ACCEPTED',2,now,{window,sponsor})).status,'conflict');
 assert.equal((await transition('ACCEPTED',2,now,{window,sponsor:{...sponsor,reviewedFareCents:2200}})).status,'updated');
 assert.equal((await transition('ENROUTE',3,now+2*minute)).status,'updated');
 assert.equal((await transition('ACCEPTED',4,now+3*minute)).status,'updated');
 assert.equal(c.readDriverStandard(actor,id).booking.venueBilling.approvedFareCents,2200);
 assert.equal((await transition('PICKED_UP',5,now+4*minute)).status,'updated');
 assert.equal((await transition('ACCEPTED',6,now+5*minute)).status,'conflict');
 assert.equal(db.prepare('SELECT count(*) n FROM venue_receivables').get().n,0);
});

test('approved venue fare correction preserves original evidence, verifies same payer, and refuses frozen invoice',async t=>{
 const {c,db,id,transition,window}=fixture(t);
 assert.equal((await transition('ACCEPTED',1,now,{window,sponsor})).status,'updated');
 const amend=(revision,status,amount,commandId,extra={})=>c.transitionDriverStandard(actor,{id,expectedRevision:revision,commandId,status,correctFare:true,sponsor:{...sponsor,reviewedFareCents:amount,...extra}},now+40*minute);
 assert.equal((await amend(2,'ACCEPTED',2200,'wrong-payer',{accountId:'other'})).status,'conflict');
 const first=await amend(2,'ACCEPTED',2200,'fare-a');assert.equal(first.status,'updated');
 assert.deepEqual(await amend(2,'ACCEPTED',2200,'fare-a'),first);
 assert.equal(JSON.parse(db.prepare('SELECT previous_canonical FROM venue_fare_amendments').get().previous_canonical).fareCents,2050);
 assert.equal((await transition('PICKED_UP',3,now+10*minute)).status,'updated');
 assert.equal((await transition('COMPLETED',4,now+30*minute)).status,'updated');
 const corrected=await amend(5,'COMPLETED',2400,'fare-b');assert.equal(corrected.status,'updated');
 assert.equal(JSON.parse(db.prepare('SELECT record FROM venue_receivables').get().record).fareCents,2400);
 assert.equal(JSON.parse(db.prepare('SELECT previous_receivable FROM venue_fare_amendments WHERE prior_revision=5').get().previous_receivable).fareCents,2200);
 assert.equal(readDriverPayment(c.sql,id).recordedOutstandingCents,2400);
 db.prepare("UPDATE venue_receivables SET state='frozen' WHERE booking_id=?").run(id);
 assert.equal((await amend(6,'COMPLETED',2500,'fare-c')).status,'conflict');
 assert.equal(JSON.parse(db.prepare('SELECT record FROM venue_receivables').get().record).fareCents,2400);
});
test('actual same-day historical sponsor import is atomic, idempotent and never claims a reservation or rider payment',t=>{
 const {c,db}=fixture(t),serviceDate='2026-12-28',request='ACactual-fixture',id='historical-ride',stamp=new Date(now+minute).toISOString();
 const approval={...sponsor,reviewedFareCents:2250,inquiryId:request};
 const booking={id,type:'ASAP',source:'MANUAL',status:'REQUESTED',createdAt:stamp,updatedAt:stamp,scheduledFor:null,pickup:{address:'Venue'},dropoff:{address:'Verified dropoff'},stops:[],rider:{riderId:null,name:'',phone:'4055550100',partySize:2},pricing:{estimate:22.5},metrics:{miles:12,minutes:25},metadata:{venueSponsorshipRequired:true,historicalSourceReference:request,historicalRouteEstimate:true}};
 const cmd={booking,draftHash:'b'.repeat(64),sourceReference:request,serviceDate,sponsor:approval},venue={id:sponsor.accountId,active:true},store=c.standardRiders;
 const attempt=(value=cmd,who=actor,account=venue)=>store.importHistoricalVenue(who,value,now+minute,account);
 assert.equal(attempt({...cmd,serviceDate:'2026-12-27'}).status,'conflict');
 assert.equal(attempt(cmd,{role:'rider',id:'rider-fixture'}).status,'conflict');
 assert.equal(attempt(cmd,actor,{...venue,active:false}).status,'conflict');
 db.exec("CREATE TRIGGER fail_import BEFORE INSERT ON venue_receivables BEGIN SELECT RAISE(ABORT,'injected'); END");
 assert.throws(()=>attempt());
 assert.equal(db.prepare('SELECT count(*) n FROM standard_rider_records WHERE id=?').get(id).n,0);
 assert.equal(db.prepare('SELECT count(*) n FROM booking_state WHERE id=?').get(id).n,0);
 db.exec('DROP TRIGGER fail_import');
 const result=attempt();assert.deepEqual(result,{status:'completed',id,revision:3});
 assert.deepEqual(attempt(),{status:'completed',id,revision:3,replayed:true});
 assert.equal(attempt({...cmd,draftHash:'c'.repeat(64)}).status,'conflict');
 const second={...cmd,booking:{...booking,id:'duplicate'},draftHash:'d'.repeat(64)};assert.equal(attempt(second).status,'conflict');
 const sameRoute={...second,booking:{...second.booking,metadata:{...booking.metadata,historicalSourceReference:'ACanother-fixture'}},sourceReference:'ACanother-fixture',sponsor:{...approval,inquiryId:'ACanother-fixture'}};
 assert.equal(attempt(sameRoute).status,'conflict');
 const record=c.readDriverStandard(actor,id);assert.equal(record.booking.status,'COMPLETED');assert.equal(record.booking.pricing.estimate,22.5);assert.equal(record.booking.metadata.historicalCompletion.serviceDate,serviceDate);
 assert.equal(db.prepare('SELECT count(*) n FROM venue_receivables WHERE booking_id=?').get(id).n,1);
 assert.equal(db.prepare('SELECT booking_id FROM venue_inquiry_links WHERE inquiry_id=?').get(request).booking_id,id);
 assert.equal(db.prepare('SELECT count(*) n FROM reservations WHERE id=?').get(id).n,0);
 assert.equal(readCoordinatorPaymentHistory(c.sql,id,now+minute).collectibleCents,0);assert.equal(c.standardHistoryNeedsReview(id,now+minute),false);
});
