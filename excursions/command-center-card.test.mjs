import test from 'node:test';
import assert from 'node:assert/strict';
import {excursionCardModel,createHoldAlertTracker,renderExcursionCard} from './command-center-card.mjs';
const m=60000,now=1000*m;
const view={id:'a',revision:4,status:'active',durationMinutes:120,elapsedMs:75*m,itinerary:{description:'Yukon Christmas in the Park'},estimate:{totalCents:12000,balanceCents:6000},paidCents:6000,accrued:{totalCents:12000,balanceCents:6000}};
test('active card displays timer, current fare and valid actions',()=>{
 const model=excursionCardModel(view,now);
 assert.equal(model.elapsed,'01:15:00');assert.equal(model.remaining,'00:45:00');
 assert.equal(model.current,'$120.00');assert.equal(model.balance,'$60.00');
 assert.deepEqual(model.actions,['extend','finish']);
});
test('hold alerts fire once per threshold and never replay older thresholds',()=>{
 const track=createHoldAlertTracker(),hold={...view,status:'awaiting_payment',holdExpiresMs:now+20*m};
 assert.equal(track(hold,now),null);
 assert.equal(track(hold,now+5*m),15);assert.equal(track(hold,now+6*m),null);
 assert.equal(track(hold,now+15*m),5);assert.equal(track(hold,now+14*m),null);
 assert.equal(track(hold,now+20*m),0);assert.equal(track(hold,now+21*m),null);
});
test('reconnection late in hold emits only current threshold and active rides emit no hold alert',()=>{
 const track=createHoldAlertTracker(),hold={...view,status:'awaiting_payment',holdExpiresMs:now+4*m};
 assert.equal(track(hold,now),5);assert.equal(track(hold,now),null);
 assert.equal(track(view,now),null);
});
test('rendered card uses text nodes and disables unavailable controls',()=>{
 const node=tag=>({tag,children:[],append(...nodes){this.children.push(...nodes)},addEventListener(type,fn){this.handler=fn}});
 const container={ownerDocument:{createElement:node},replaceChildren(...nodes){this.children=nodes}};
 let sent;
 renderExcursionCard(container,{...view,itinerary:{description:'<script>unsafe</script>'}},{nowMs:now,enabledActions:['finish'],onCommand:c=>{sent=c}});
 const section=container.children[0],buttons=section.children.filter(x=>x.tag==='button');
 assert.equal(section.children[0].textContent,'<script>unsafe</script>');
 assert.equal(buttons[0].disabled,true);assert.equal(buttons[1].disabled,false);
 buttons[1].handler();assert.deepEqual(sent,{id:'a',expectedRevision:4,action:'finish'});
});

test('operational driver card exposes arrival, scheduled start and elapsed no-show control',()=>{
 const confirmed={...view,status:'confirmed',pickupMs:now,driverPresentMs:null};
 const options={operationalTiming:true};
 assert.deepEqual(excursionCardModel(confirmed,now,options).actions,['arrive','cancel']);
 const early={...confirmed,driverPresentMs:now-m};
 assert.deepEqual(excursionCardModel(early,now-m,options).actions,['cancel']);
 assert.deepEqual(excursionCardModel(early,now,options).actions,['cancel','start']);
 assert.deepEqual(excursionCardModel(early,now+15*m,options).actions,['cancel','start','no_show']);
 assert.deepEqual(excursionCardModel(confirmed,now).actions,['start','cancel']);
});

test('expired unpaid hold displays no collection action or amount due and remains cancellable',()=>{
 const node=tag=>({tag,children:[],append(...nodes){this.children.push(...nodes)},addEventListener(){}});
 const container={ownerDocument:{createElement:node},replaceChildren(...nodes){this.children=nodes}};
 const model=renderExcursionCard(container,{...view,status:'awaiting_payment',paidCents:0,holdExpiresMs:now},{nowMs:now,compact:true,enabledActions:['cancel']});
 assert.equal(model.status,'expired');assert.deepEqual(model.actions,['cancel']);
 const fields=container.children[0].children.find(x=>x.tag==='dl').children;
 assert.equal(fields.find(x=>x.children[0].textContent==='Deposit due now').children[1].textContent,'$0.00');
});

test('cancelled history never presents original quote as collectible balance',()=>{
 const node=tag=>({tag,children:[],append(...nodes){this.children.push(...nodes)},addEventListener(){}});
 const container={ownerDocument:{createElement:node},replaceChildren(...nodes){this.children=nodes}};
 const cancelled={...view,status:'cancelled',paidCents:0,estimate:{totalCents:12000,balanceCents:12000},accrued:null};
 const read=()=>Object.fromEntries(container.children[0].children.find(x=>x.tag==='dl').children.map(x=>x.children.map(v=>v.textContent)));
 renderExcursionCard(container,{...cancelled,paymentReviewRequired:false},{nowMs:now,compact:true});
 assert.deepEqual(read(),{'Original estimated fare':'$120.00','Payment recorded':'$0.00','Amount due now':'$0.00'});
 renderExcursionCard(container,{...cancelled,paymentReviewRequired:true,refundDueCents:6000},{nowMs:now,compact:true});
 assert.equal(read()['Amount due now'],undefined);assert.equal(read()['Payment status'],'Review required');assert.equal(read()['Refund pending'],'$60.00');assert.equal(read()['Remaining balance'],undefined);
});
