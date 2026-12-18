import test from 'node:test';
import assert from 'node:assert/strict';
import {financePanelModel,mountAdminFinancePanel} from './admin-finance-panel.mjs';
const totals={recordedReceiptsCents:6000,recordedRefundsCents:0,refundDueCents:6000,recordedOutstandingCents:1500,reservationDueCents:0,unappliedVerifiedCents:1500,reviewCount:1};
const item={bookingId:'<img src=x>',rideKind:'standard',status:'balance_due',reviewRequired:true,paymentMethod:'square',finalFareCents:1500,recordedReceiptsCents:0,recordedRefundsCents:0,refundDueCents:0,recordedOutstandingCents:1500,reservationDueCents:0,unappliedVerifiedCents:1500,issues:['square_balance_unapplied']};
const page={items:[item],pageTotals:totals,nextCursor:'next'};
class Node{
 constructor(tag,doc){this.tag=tag;this.ownerDocument=doc;this.children=[];this.textContent='';this.handlers={};}
 append(...nodes){this.children.push(...nodes)}
 replaceChildren(...nodes){this.children=nodes}
 setAttribute(){}
 addEventListener(name,fn){this.handlers[name]=fn}
 get all(){return [this,...this.children.flatMap(n=>n.all)]}
}
function root(){const doc={createElement:tag=>new Node(tag,doc)};return doc.createElement('div')}
const texts=r=>r.all.map(n=>n.textContent).join(' ');
test('finance panel labels recorded page amounts and prioritizes payment review',()=>{
 const m=financePanelModel(page);
 assert.equal(m.items[0].status,'Review required');assert.equal(m.items[0].unapplied,'$15.00');
 assert.equal(m.totals[0].value,'$60.00');assert.equal(m.totals.at(-1).value,'1');
 assert.throws(()=>financePanelModel({...page,nextCursor:123}));
});
test('panel renders text only and provides no collection or refund actions',async()=>{
 const r=root(),panel=mountAdminFinancePanel(r,{loadPage:async()=>page});await panel.ready;
 assert.match(texts(r),/Current page only/);assert.match(texts(r),/Review before collecting/);
 assert.ok(texts(r).includes('<img src=x>'));assert.equal(r.all.some(n=>n.tag==='img'),false);
 assert.deepEqual(r.all.filter(n=>n.tag==='button').map(n=>n.textContent),['Previous','Refresh','Next']);
 panel.dispose();assert.equal(r.children.length,0);
});
test('panel clears old financial data during failed refresh and never leaks error details',async()=>{
 const r=root();let fail=false;
 const panel=mountAdminFinancePanel(r,{loadPage:async()=>{if(fail)throw Error('private credential');return page}});
 await panel.ready;fail=true;await panel.refresh();
 assert.match(texts(r),/Financial records unavailable/);assert.doesNotMatch(texts(r),/private credential|\$60\.00/);
});
test('disposed panel ignores late financial responses',async()=>{
 const r=root();let resolve;const panel=mountAdminFinancePanel(r,{loadPage:()=>new Promise(r=>resolve=r)});
 panel.dispose();resolve(page);await panel.ready;assert.equal(r.children.length,0);
});
test('older request cannot overwrite a newer refresh',async()=>{
 const r=root(),pending=[];const panel=mountAdminFinancePanel(r,{loadPage:()=>new Promise(r=>pending.push(r))});
 const newer=panel.refresh();pending[1]({...page,items:[],nextCursor:null});await newer;
 pending[0](page);await panel.ready;assert.match(texts(r),/No financial records/);assert.doesNotMatch(texts(r),/Review before collecting/);
});
