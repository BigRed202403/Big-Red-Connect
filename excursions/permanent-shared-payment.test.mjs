import test from 'node:test';import assert from 'node:assert/strict';import {openSharedDriverPayment,driverPaymentSummary} from './permanent-shared-payment.mjs';
class El{constructor(tag){this.tag=tag;this.children=[];this.value='';this.events={};this.hidden=false;this.disabled=false}append(...children){this.children.push(...children);if(this.tag==='select'&&this.children.length===1)this.value=this.children[0].value}replaceChildren(...children){this.children=children}addEventListener(k,fn){this.events[k]=fn}showModal(){}close(){}querySelectorAll(){return []}}
const all=e=>[e,...e.children.flatMap(all)];
test('reservation balance shows current due separately from estimate and hides cash transfer reference',async()=>{
 const payment={bookingId:'booking',revision:1,rideKind:'excursion',rideStatus:'awaiting_payment',status:'reservation_due',receivedCents:0,reservationDueCents:6000,balanceDueCents:0,estimatedAfterReservationCents:6000,tipCents:0,refundDueCents:0,reviewRequired:false};
 const doc={body:new El('body'),createElement:t=>new El(t)};const calls=[];
 await openSharedDriverPayment('booking',{doc,notify:()=>assert.fail(),fetcher:async(url,opt)=>{calls.push(JSON.parse(opt.body));return Response.json({payment})}});
 assert.deepEqual(calls,[{bookingId:'booking',action:'read'}]);assert.deepEqual(driverPaymentSummary(payment).slice(0,4),[['Received',0],['Reservation due now',6000],['Ride balance due now',0],['Estimated remaining fare after reservation',6000]]);
 const els=all(doc.body),method=els.find(e=>e.tag==='select'),reference=els.find(e=>e.tag==='label'&&e.textContent==='Transfer reference');
 assert.ok(reference.hidden);assert.ok(reference.children[0].disabled);method.value='venmo';method.events.change();assert.equal(reference.hidden,false);assert.equal(reference.children[0].disabled,false);method.value='cash';method.events.change();assert.equal(reference.hidden,true);
 assert.ok(!driverPaymentSummary({...payment,estimatedAfterReservationCents:null}).some(([label])=>label.startsWith('Estimated')));
});

test('Square verification shows explicit pending status without implying payment receipt',async()=>{
 const payment={bookingId:'booking',revision:1,rideKind:'excursion',rideStatus:'awaiting_payment',status:'reservation_due',receivedCents:0,reservationDueCents:6000,balanceDueCents:0,tipCents:0,refundDueCents:0,reviewRequired:false};
 const doc={body:new El('body'),createElement:t=>new El(t)},calls=[];
 await openSharedDriverPayment('booking',{doc,fetcher:async(url,opt)=>{const b=JSON.parse(opt.body);calls.push(b);return Response.json({payment,checkout:{attemptId:'a',state:'created'},...(b.action==='square_inspect'?{verificationResult:'unpaid_or_pending'}:{})})}});
 await all(doc.body).find(e=>e.textContent==='Verify Square payment').events.click();
 assert.equal(calls.at(-1).action,'square_inspect');assert.ok(all(doc.body).some(e=>/No completed Square payment verified yet/.test(e.textContent)));
});
