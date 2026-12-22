import test from 'node:test';
import assert from 'node:assert/strict';
import {mountRiderExcursions,mountDriverExcursions,attachExcursionAddressAutocomplete} from './permanent-excursion-panel.mjs';
class El{
 constructor(tag,doc){this.tag=tag;this.ownerDocument=doc;this.children=[];this.dataset={};this.tagName=tag.toUpperCase();this.events={};this.attrs={};this.value='';this.textContent='';this.classList={add:()=>{}}}
 append(...children){this.children.push(...children)}
 prepend(...children){this.children.unshift(...children)}
 querySelectorAll(selector){return all(this).slice(1).filter(e=>selector==='details'?e.tag==='details':selector==='[data-excursion-id]'?!!e.dataset?.excursionId:false)}
 contains(e){return all(this).includes(e)}
 replaceChildren(...children){this.children=children}
 get childElementCount(){return this.children.length}
 get options(){return this.children}
 setAttribute(k,v){this.attrs[k]=v}
 addEventListener(k,f){(this.events[k]??=[]).push(f)}
 async fire(k,target=this){for(const f of this.events[k]??[])await f({target,preventDefault(){}})}
 checkValidity(){return true}
 reportValidity(){return true}
}
const doc={getElementById:()=>null,createElement:t=>new El(t,doc),createTextNode:t=>({textContent:t,children:[]})};
const all=e=>[e,...(e.children??[]).flatMap(all)];
const named=(e,name)=>all(e).find(x=>x.name===name);
const button=(e,name)=>all(e).find(x=>x.tag==='button'&&x.textContent===name);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('rider request remains collapsed, supports reviewed venue and custom, rounds planning time, and preserves secure quote/consent',async()=>{
 const container=new El('div',doc),calls=[];
 const board={serverNowMs:Date.now(),bookings:[],requestsEnabled:true,venues:[{id:'yukon',label:'Yukon Christmas in the Park',highDemandWindows:[{fromMs:0,toMs:Date.now()+864000000}]}]};
 const fetcher=async(path,opts)=>{calls.push([path,opts?.body]);return Response.json(path.endsWith('/quote')?{minimumMinutes:120,policyVersion:'v1',estimatedTotalCents:12000,pickupFeeCents:0,reservationCents:6000,estimatedAfterReservationCents:6000}:board)};
 mountRiderExcursions(container,{allowRequest:true,fetcher});await tick();
 assert.equal(all(container).some(e=>e.tag==='form'),false);const entry=all(container).find(e=>e.className==='brc-excursion-entry');assert.ok(entry);await entry.fire('click');assert.equal(entry.attrs['aria-expanded'],'true');
 const form=all(container).find(e=>e.tag==='form'),venue=named(form,'venueId'),desc=named(form,'description'),duration=named(form,'durationMinutes');
 assert.equal(venue.value,'custom');venue.value='yukon';await venue.fire('change');assert.equal(desc.value,'Yukon Christmas in the Park');
 named(form,'pickupMs').value=new Date(Date.now()+86400000).toISOString();await named(form,'pickupMs').fire('change');assert.equal(duration.options.find(e=>e.value==='60').disabled,true);
 named(form,'pickup').value='Example A';named(form,'returnToPickup').checked=false;await named(form,'returnToPickup').fire('change');named(form,'dropoff').value='Example B';
 const helperInputs=all(form).filter(e=>e.type==='number');helperInputs[0].value='60';helperInputs[1].value='75';await button(form,'Use suggested duration').fire('click');assert.equal(duration.value,'135');
 await button(form,'Calculate estimate').fire('click');const quote=JSON.parse(calls.at(-1)[1]);assert.equal(quote.draft.durationMinutes,135);assert.equal(quote.draft.itinerary.venueId,'yukon');assert.equal(quote.draft.passengers,1);
 const submit=button(form,'Submit request'),check=named(form,'acceptTerms');assert.equal(submit.disabled,true);check.checked=true;await form.fire('input',check);assert.equal(submit.disabled,false);
 await form.fire('input',named(form,'passengers'));assert.equal(submit.disabled,true);assert.equal(check.checked,false);
 venue.value='custom';await venue.fire('change');assert.equal(desc.value,'');assert.equal(duration.options.find(e=>e.value==='60').disabled,false);
 await entry.fire('click');assert.equal(entry.attrs['aria-expanded'],'false');
 assert.equal(calls.filter(c=>c[0].endsWith('/request')).length,0)
});
test('disabled or failed rider feature remains hidden',async()=>{const c=new El('div',doc);mountRiderExcursions(c,{allowRequest:true,fetcher:async()=>Response.json({bookings:[],serverNowMs:Date.now(),requestsEnabled:false})});await tick();assert.equal(c.hidden,true)});

test('seasonal choices expire at the selected pickup date and custom remains usable',async()=>{
 const container=new El('div',doc),now=Date.now(),end=now+86400000;
 const board={serverNowMs:now,bookings:[],requestsEnabled:true,venues:[{id:'old',label:'Expired',availabilityWindow:{fromMs:0,toMs:now}},{id:'lights',label:'Lights',availabilityWindow:{fromMs:0,toMs:end},highDemandWindows:[{fromMs:0,toMs:end}]}]};
 mountRiderExcursions(container,{allowRequest:true,fetcher:async()=>Response.json(board)});await tick();
 const entry=all(container).find(e=>e.className==='brc-excursion-entry');await entry.fire('click');
 const form=all(container).find(e=>e.tag==='form'),venue=named(form,'venueId'),desc=named(form,'description'),pickup=named(form,'pickupMs');
 assert.deepEqual(venue.options.map(v=>v.value),['custom','lights']);venue.value='lights';await venue.fire('change');assert.equal(desc.value,'Lights');
 pickup.value=new Date(end).toISOString();await pickup.fire('change');assert.deepEqual(venue.options.map(v=>v.value),['custom']);assert.equal(venue.value,'custom');assert.equal(desc.value,'');
 desc.value='Custom outing';pickup.value=new Date(end+1000).toISOString();await pickup.fire('change');assert.equal(desc.value,'Custom outing');
 pickup.value=new Date(end-1000).toISOString();await pickup.fire('change');assert.deepEqual(venue.options.map(v=>v.value),['custom','lights']);assert.equal(venue.value,'custom');
});

test('route helper uses typed itinerary stops, fills driving estimate and invalidates changed route',async()=>{
 const container=new El('div',doc),calls=[];
 const fetcher=async(path,opts)=>{calls.push([path,opts?.body]);return Response.json(path.endsWith('/duration')?{drivingMinutes:47}:{serverNowMs:Date.now(),bookings:[],requestsEnabled:true,venues:[]})};
 mountRiderExcursions(container,{allowRequest:true,fetcher});await tick();await all(container).find(e=>e.className==='brc-excursion-entry').fire('click');
 const form=all(container).find(e=>e.tag==='form'),stops=named(form,'routeStop1'),stop2=named(form,'routeStop2'),inputs=all(form).filter(e=>e.type==='number');
 named(form,'pickup').value='A';named(form,'returnToPickup').checked=false;await named(form,'returnToPickup').fire('change');named(form,'dropoff').value='D';await button(form,'Add a stop').fire('click');stops.value='B';await button(form,'Add a stop').fire('click');stop2.value='C';await button(form,'Estimate driving time').fire('click');
 assert.deepEqual(JSON.parse(calls.at(-1)[1]),{pickup:'A',dropoff:'D',stops:['B','C']});assert.equal(inputs[0].value,'47');
 inputs[1].value='30';await button(form,'Use suggested duration').fire('click');assert.equal(named(form,'durationMinutes').value,'90');
 stops.value='Different';await stops.fire('input');assert.equal(inputs[0].value,'');
 assert.equal(calls.filter(c=>c[0].endsWith('/request')).length,0);
});

test('autocomplete lazily attaches once, requests minimal Google fields and invalidates selected route',async()=>{
 const container=new El('div',doc),widgets=[],calls=[];
 class Autocomplete{constructor(input,options){this.input=input;this.options=options;widgets.push(this)}addListener(n,f){this.select=f}getPlace(){return this.place}}
 class Bounds{constructor(a,b){this.a=a;this.b=b}}
 let loads=0;const placesLoader=async()=>{loads++;return {places:{Autocomplete},LatLngBounds:Bounds}};
 const board={serverNowMs:Date.now(),bookings:[],requestsEnabled:true,venues:[]};
 mountRiderExcursions(container,{allowRequest:true,placesLoader,fetcher:async(path,opts)=>{calls.push([path,opts?.body]);return Response.json(path.endsWith('/duration')?{drivingMinutes:40}:board)}});await tick();
 assert.equal(loads,0);await all(container).find(e=>e.className==='brc-excursion-entry').fire('click');assert.equal(loads,0);
 const form=all(container).find(e=>e.tag==='form'),pickup=named(form,'pickup'),dropoff=named(form,'dropoff'),stop=named(form,'routeStop1'),drive=all(form).find(e=>e.type==='number');
 await pickup.fire('focus');await pickup.fire('focus');assert.equal(loads,1);assert.equal(widgets.length,1);assert.deepEqual(widgets[0].options.fields,['formatted_address','place_id']);assert.equal(widgets[0].options.componentRestrictions.country,'us');
 widgets[0].place={formatted_address:'123 Example Street',place_id:'test'};widgets[0].select();assert.equal(pickup.value,'123 Example Street');named(form,'returnToPickup').checked=false;await named(form,'returnToPickup').fire('change');dropoff.value='Example dropoff';
 await button(form,'Add a stop').fire('click');await stop.fire('focus');widgets[1].place={formatted_address:'456 Example Street',place_id:'stop'};widgets[1].select();await button(form,'Estimate driving time').fire('click');
 assert.equal(drive.value,'40');assert.deepEqual(JSON.parse(calls.at(-1)[1]),{pickup:'123 Example Street',dropoff:'Example dropoff',stops:['456 Example Street']});
 widgets[1].place={formatted_address:'789 Example Street',place_id:'next'};widgets[1].select();assert.equal(drive.value,'');
 widgets[0].place={name:'unresolved'};widgets[0].select();assert.equal(pickup.value,'123 Example Street');
});
test('unavailable Maps does not prevent manual address entry',async()=>{const input=new El('input',doc);input.value='Manual address';attachExcursionAddressAutocomplete(input,{loadPlaces:async()=>{throw Error('offline')}});await input.fire('focus');assert.equal(input.value,'Manual address')});

test('default excursion requires only basic details; round trip and quote-first flow',async()=>{
 const container=new El('div',doc),calls=[];
 const board={serverNowMs:Date.now(),bookings:[],requestsEnabled:true,venues:[]};
 const fetcher=async(path,opts)=>{calls.push([path,opts?.body]);return Response.json(path.endsWith('/quote')?{minimumMinutes:60,policyVersion:'v1',estimatedTotalCents:12000,pickupFeeCents:0,reservationCents:6000,estimatedAfterReservationCents:6000}:board)};
 mountRiderExcursions(container,{allowRequest:true,fetcher});await tick();await all(container).find(e=>e.className==='brc-excursion-entry').fire('click');
 const form=all(container).find(e=>e.tag==='form'),same=named(form,'returnToPickup'),pickup=named(form,'pickup'),dropoff=named(form,'dropoff'),check=named(form,'acceptTerms'),submit=button(form,'Submit request'),calculate=button(form,'Calculate estimate');
 assert.equal(same.checked,true);assert.equal(dropoff.disabled,true);assert.equal(dropoff.required,false);assert.equal(submit.hidden,true);assert.equal(all(form).find(e=>e.tag==='details'&&all(e).some(x=>x.textContent==='Seasonal destination suggestions')).hidden,true);
 pickup.value='Example pickup';named(form,'description').value='Sightseeing';named(form,'pickupMs').value=new Date(Date.now()+86400000).toISOString();
 await calculate.fire('click');const draft=JSON.parse(calls.at(-1)[1]).draft;assert.equal(draft.itinerary.pickup,'Example pickup');assert.equal(draft.itinerary.dropoff,'Example pickup');assert.equal(draft.itinerary.description,'Sightseeing');assert.equal(calculate.hidden,true);assert.equal(submit.hidden,false);assert.equal(submit.disabled,true);
 same.checked=false;await same.fire('change');assert.equal(dropoff.disabled,false);assert.equal(dropoff.required,true);assert.equal(calculate.hidden,false);assert.equal(submit.hidden,true);assert.equal(check.checked,false);
 dropoff.value='Different dropoff';await calculate.fire('click');assert.equal(JSON.parse(calls.at(-1)[1]).draft.itinerary.dropoff,'Different dropoff');
 assert.equal(calls.filter(c=>c[0].endsWith('/request')).length,0);assert.equal(calls.filter(c=>c[0].endsWith('/duration')).length,0);
});

test('event and optional stop addresses entered once power both routing and the driver itinerary',async()=>{
 const container=new El('div',doc),calls=[];
 const board={serverNowMs:Date.now(),bookings:[],requestsEnabled:true,venues:[]};
 const fetcher=async(path,opts)=>{calls.push([path,opts?.body]);return Response.json(path.endsWith('/duration')?{drivingMinutes:45}:path.endsWith('/quote')?{minimumMinutes:60,policyVersion:'v1',estimatedTotalCents:12000,pickupFeeCents:0,reservationCents:6000,estimatedAfterReservationCents:6000}:board)};
 mountRiderExcursions(container,{allowRequest:true,fetcher});await tick();await all(container).find(e=>e.className==='brc-excursion-entry').fire('click');
 const form=all(container).find(e=>e.tag==='form');named(form,'pickup').value='Home';named(form,'description').value='Night out';named(form,'eventAddress').value='Event address';
 await button(form,'Add a stop').fire('click');named(form,'routeStop1').value='Dinner address';named(form,'pickupMs').value=new Date(Date.now()+86400000).toISOString();
 await button(form,'Estimate driving time').fire('click');assert.deepEqual(JSON.parse(calls.at(-1)[1]),{pickup:'Home',dropoff:'Home',stops:['Event address','Dinner address']});
 await button(form,'Calculate estimate').fire('click');const q=JSON.parse(calls.at(-1)[1]);assert.equal(q.draft.itinerary.description,'Night out · Event: Event address · Stop: Dinner address');assert.equal(q.draft.itinerary.dropoff,'Home');
 named(form,'eventAddress').value='Changed address';await form.fire('input',named(form,'eventAddress'));assert.equal(button(form,'Submit request').hidden,true);
});

test('driver requested card has compact fare, clear approval, and no pre-trip timer or writes', async()=>{
 const container=new El('div',doc), calls=[];
 const view={id:'excursion-test',revision:1,status:'requested',pickupMs:Date.now()+86400000,durationMinutes:120,passengers:3,minimum:60,elapsedMs:0,paidCents:0,estimate:{totalCents:12000,balanceCents:12000},itinerary:{description:'Example tour · Event: Example address',pickup:'A',dropoff:'B',venueLabel:'Custom itinerary'}};
 const dispose=mountDriverExcursions(container,{fetcher:async(path,options)=>{calls.push([path,options?.method]);return Response.json({serverNowMs:Date.now(),bookings:[view],ownerReviewEnabled:true,refundMaintenanceEnabled:true})}});
 try{await tick();const nodes=all(container),values=nodes.map(x=>x.textContent);
 assert.ok(values.includes('Example tour'));assert.ok(values.includes('Awaiting approval'));assert.ok(values.includes('$120.00'));assert.ok(values.includes('$60.00'));assert.ok(values.includes('View itinerary'));assert.ok(values.includes('Approve & request deposit'));assert.ok(!values.includes('Elapsed time'));assert.ok(!values.includes('Current fare'));assert.deepEqual(calls,[['/secure-admin/excursions/board',undefined]]);
 }finally{dispose()}
});

test('pickup driving minutes automatically populate and owner can override without repeated routing',async()=>{const container=new El('div',doc),calls=[];const view={id:'excursion-estimate',revision:1,status:'requested',pickupMs:Date.now()+86400000,durationMinutes:120,passengers:3,minimum:60,elapsedMs:0,paidCents:0,estimate:{totalCents:12000,balanceCents:12000},itinerary:{description:'Tour',pickup:'A',dropoff:'B'}};const dispose=mountDriverExcursions(container,{fetcher:async(path,opts)=>{calls.push(path);if(path.endsWith('/pickup-travel')){assert.deepEqual(JSON.parse(opts.body),{id:view.id});return Response.json({minutes:17})}return Response.json({serverNowMs:Date.now(),bookings:[view],ownerReviewEnabled:true,pickupTravelEnabled:true})}});try{await tick();await tick();let input=all(container).find(e=>e.type==='number');assert.equal(input.value,'17');input.value='22';await input.fire('input');await button(container,'Refresh excursions').fire('click');await tick();input=all(container).find(e=>e.type==='number');assert.equal(input.value,'22');assert.equal(calls.filter(x=>x.endsWith('/pickup-travel')).length,1)}finally{dispose()}});

test('rider sees correct reservation and estimate, alternate contact options, and one validated Square link',async()=>{
 const c=new El('div',doc),calls=[],now=Date.now(),view={id:'ride',status:'awaiting_payment',revision:2,pickupMs:now+86400000,holdExpiresMs:now+3600000,durationMinutes:120,passengers:3,paidCents:0,itinerary:{description:'Purcell Lights',pickup:'A',dropoff:'B'},estimate:{totalCents:12000,balanceCents:12000}};
 mountRiderExcursions(c,{fetcher:async(path,opts)=>{calls.push([path,opts?.body]);return Response.json(path.endsWith('/payment')?{status:'created',url:'https://square.link/u/valid'}:{bookings:[view],serverNowMs:now,paymentsEnabled:true})}});await tick();
 const texts=all(c).map(e=>e.textContent);assert.ok(texts.includes('Reservation payment required'));assert.ok(texts.includes('Estimated balance after reservation'));assert.equal(texts.filter(t=>t==='$60.00').length,2);
 const pay=button(c,'Pay $60.00 reservation');assert.ok(pay);assert.equal(calls.length,1);for(const method of ['Cash App','Venmo','Cash']){const link=all(c).find(e=>e.textContent==='Arrange '+method);assert.match(link.href,/^sms:\+14053784024/)}
 await pay.fire('click');assert.equal(pay.hidden,true);const link=all(c).find(e=>e.textContent==='Continue to secure Square checkout');assert.equal(link.hidden,false);assert.equal(link.href,'https://square.link/u/valid');assert.equal(JSON.parse(calls.at(-1)[1]).action,'open');
});

test('scenic tour submits an area without inventing a fixed event address and itemizes fare',async()=>{
 const container=new El('div',doc),calls=[];
 const board={serverNowMs:Date.now(),bookings:[],requestsEnabled:true,venues:[]};
 mountRiderExcursions(container,{allowRequest:true,fetcher:async(path,opts)=>{calls.push([path,opts?.body]);return Response.json(path.endsWith('/quote')?{minimumMinutes:60,policyVersion:'v1',estimatedTotalCents:16000,pickupFeeCents:1000,reservationCents:6000,estimatedAfterReservationCents:10000}:board)}});await tick();
 await all(container).find(e=>e.className==='brc-excursion-entry').fire('click');
 const form=all(container).find(e=>e.tag==='form'),tour=named(form,'tourType'),area=named(form,'tourArea');
 tour.value='neighborhood';await tour.fire('change');assert.equal(area.required,true);assert.equal(area.disabled,false);area.value='Norman neighborhoods';
 named(form,'description').value='Lights';named(form,'pickup').value='A';named(form,'pickupMs').value=new Date(Date.now()+86400000).toISOString();
 named(form,'durationMinutes').value='150';await button(form,'Calculate estimate').fire('click');
 const d=JSON.parse(calls.at(-1)[1]).draft;assert.equal(d.itinerary.type,'neighborhood');assert.equal(d.itinerary.description,'Lights · Tour area: Norman neighborhoods');assert.equal(d.itinerary.dropoff,'A');
 assert.ok(all(form).some(e=>e.textContent==='Hourly fare'));assert.ok(all(form).some(e=>e.textContent==='$150.00'));assert.ok(all(form).some(e=>e.textContent==='$10.00'));
});

test('rider history hides verify only with explicit ledger clearance and keeps uncertainty visible',async()=>{
 const container=new El('div',doc),now=Date.now(),base={revision:2,status:'cancelled',pickupMs:now+86400000,durationMinutes:120,passengers:1,paidCents:0,itinerary:{description:'Tour',pickup:'A',dropoff:'B'},estimate:{totalCents:12000,balanceCents:12000}};
 const dispose=mountRiderExcursions(container,{fetcher:async()=>Response.json({serverNowMs:now,paymentsEnabled:true,bookings:[{...base,id:'clear',paymentReviewRequired:false},{...base,id:'review',paymentReviewRequired:true},{...base,id:'unknown'}]})});
 try{await tick();const history=all(container).find(e=>e.className==='brc-excursion-history');assert.ok(history);assert.equal(history.open,false);assert.equal(button(history,'Verify payment'),undefined);assert.equal(all(container).filter(e=>e.textContent==='Verify payment').length,2);history.open=true;await button(container,'Update excursion status').fire('click');assert.equal(all(container).find(e=>e.className==='brc-excursion-history').open,true)}finally{dispose()}
});

test('rider expiry refreshes automatically, removes collection and preserves unresolved verification',async()=>{
 const container=new El('div',doc),now=Date.now(),view={id:'hold',revision:2,status:'awaiting_payment',pickupMs:now+86400000,holdExpiresMs:now+15,durationMinutes:120,passengers:1,paidCents:0,itinerary:{description:'Tour',pickup:'A',dropoff:'B'},estimate:{totalCents:12000,balanceCents:12000}},calls=[];
 const dispose=mountRiderExcursions(container,{fetcher:async(path,opts)=>{calls.push([path,opts.method]);return Response.json({serverNowMs:Date.now(),bookings:[view],paymentsEnabled:true})}});
 try{await tick();assert.ok(button(container,'Pay $60.00 reservation'));await new Promise(r=>setTimeout(r,100));assert.ok(all(container).some(e=>e.textContent==='Reservation hold expired'));assert.equal(button(container,'Pay $60.00 reservation').hidden,true);assert.ok(button(container,'Verify payment'));assert.ok(calls.length>=2);assert.ok(calls.every(c=>c[1]===undefined))}finally{dispose()}
});

test('driver expiry refreshes at the boundary and exposes renewal without a page reload',async()=>{
 const container=new El('div',doc),now=Date.now(),view={id:'hold',revision:2,status:'awaiting_payment',pickupMs:now+86400000,holdExpiresMs:now+15,durationMinutes:120,passengers:1,minimum:60,elapsedMs:0,paidCents:0,itinerary:{description:'Tour',pickup:'A',dropoff:'B'},estimate:{totalCents:12000,balanceCents:12000}},calls=[];
 const dispose=mountDriverExcursions(container,{fetcher:async(path,opts)=>{calls.push([path,opts.method]);const at=Date.now();return Response.json({serverNowMs:at,bookings:[{...view,renewalAvailable:at>=view.holdExpiresMs}],ownerReviewEnabled:true})}});
 try{await tick();assert.ok(all(container).some(e=>e.textContent==='Awaiting deposit'));await new Promise(r=>setTimeout(r,100));assert.ok(all(container).some(e=>e.textContent==='Reservation hold expired'));assert.ok(button(container,'Renew reservation hold'));assert.ok(calls.every(c=>c[1]===undefined));const style=all(container).find(e=>e.tag==='style');assert.match(style.textContent,/#dispatchList:has\(> \[data-excursion-id\]\)/)}finally{dispose()}
});

test('manual driver refresh during an in-flight refresh is not dropped',async()=>{
 const container=new El('div',doc),now=Date.now(),board={serverNowMs:now,bookings:[]};
 let count=0,release;
 const dispose=mountDriverExcursions(container,{fetcher:async()=>{count++;if(count===2)await new Promise(r=>{release=r});return Response.json(board)}});
 try{await tick();const b=button(container,'Refresh excursions');const first=b.fire('click');await tick();await b.fire('click');assert.equal(count,2);release();await first;await tick();assert.equal(count,3)}finally{dispose()}
});

test('driver history collapses only ledger-cleared records and leaves payment exceptions outside',async()=>{
 const container=new El('div',doc),now=Date.now(),base={revision:2,status:'cancelled',pickupMs:now+86400000,durationMinutes:120,passengers:1,minimum:60,elapsedMs:0,paidCents:0,itinerary:{description:'Tour',pickup:'A',dropoff:'B'},estimate:{totalCents:12000,balanceCents:12000}};
 const dispose=mountDriverExcursions(container,{fetcher:async()=>Response.json({serverNowMs:now,bookings:[],history:[{...base,id:'clear',paymentReviewRequired:false},{...base,id:'review',paymentReviewRequired:true}]})});
 try{await tick();const h=all(container).find(e=>e.className==='brc-excursion-history');assert.equal(h.open,false);assert.ok(all(h).some(e=>e.dataset.excursionId==='clear'));assert.equal(all(h).some(e=>e.dataset.excursionId==='review'),false);assert.ok(all(container).some(e=>e.textContent==='Payment or refund requires review'))}finally{dispose()}
});

test('Rider Hub clear and restore shares local history set and never hides financial exceptions',async()=>{
 const hidden=new Set(),localDoc={...doc,defaultView:{getHiddenSet:()=>hidden}};localDoc.createElement=t=>new El(t,localDoc);
 const container=new El('div',localDoc),now=Date.now(),base={revision:2,status:'cancelled',pickupMs:now+86400000,durationMinutes:120,passengers:1,paidCents:0,itinerary:{description:'Tour',pickup:'A',dropoff:'B'},estimate:{totalCents:12000,balanceCents:12000}};
 const dispose=mountRiderExcursions(container,{fetcher:async()=>Response.json({serverNowMs:now,paymentsEnabled:true,bookings:[{...base,id:'clear',paymentReviewRequired:false},{...base,id:'review',paymentReviewRequired:true}]})});
 try{await tick();localDoc.defaultView.__brcHideClearedExcursions(hidden);assert.deepEqual([...hidden],['clear']);await localDoc.defaultView.__brcRefreshRiderExcursions();assert.equal(all(container).some(e=>e.className==='brc-excursion-history'),false);assert.ok(button(container,'Verify payment'));hidden.clear();await localDoc.defaultView.__brcRefreshRiderExcursions();assert.ok(all(container).some(e=>e.className==='brc-excursion-history'))}finally{dispose()}
});

test('unified dispatch keeps both service types and payment review controls in one board',async()=>{
 class Node extends El{
  append(...nodes){for(const n of nodes){n.remove?.();n.parent=this;this.children.push(n)}}
  prepend(...nodes){for(const n of nodes.reverse()){n.remove?.();n.parent=this;this.children.unshift(n)}}
  remove(){if(this.parent){this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null}}
  replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.append(...nodes)}
  before(n){const parent=this.parent;n.remove();n.parent=parent;parent.children.splice(parent.children.indexOf(this),0,n)}
  hasAttribute(k){return k.startsWith('data-')&&Object.hasOwn(this.dataset,k.slice(5).replace(/-([a-z])/g,(_,s)=>s.toUpperCase()))}
  querySelectorAll(k){if(k.startsWith('['))return all(this).slice(1).filter(e=>e.hasAttribute?.(k.slice(1,-1)));if(k.startsWith('.'))return all(this).slice(1).filter(e=>e.className===k.slice(1));return super.querySelectorAll(k)}
  querySelector(k){return this.querySelectorAll(k)[0]??null}
 }
 const localDoc={...doc};localDoc.createElement=t=>new Node(t,localDoc);const root=new Node('div',localDoc),target=new Node('div',localDoc),tools=new Node('div',localDoc);root.append(target,tools);localDoc.getElementById=id=>id==='dispatchList'?target:null;
 const std=(status,review,start)=>{const n=new Node('article',localDoc);n.dataset={brcStandardStatus:status,brcPaymentReview:String(review),brcStart:String(start)};return n};
 const regular=std('REQUESTED',true,10),settled=std('COMPLETED',false,20),review=std('COMPLETED',true,30);target.append(regular,settled,review);
 const now=Date.now(),view={id:'tour',revision:2,status:'cancelled',pickupMs:now+86400000,durationMinutes:120,passengers:1,minimum:60,elapsedMs:0,paidCents:0,itinerary:{description:'Tour',pickup:'A',dropoff:'B'},estimate:{totalCents:12000,balanceCents:12000},paymentReviewRequired:false};
 globalThis.__brcUnifiedDispatchRelease=true;
 const dispose=mountDriverExcursions(tools,{fetcher:async()=>Response.json({serverNowMs:now,bookings:[{...view,id:'active',status:'confirmed'}],history:[view]})});
 try{await tick();const h=target.querySelector('.brc-unified-history');assert.ok(h);assert.ok(h.contains(settled));assert.ok(h.contains(all(h).find(e=>e.dataset.excursionId==='tour')));assert.ok(target.contains(regular));assert.ok(target.contains(review));assert.equal(h.contains(review),false);await button(root,'Excursions').fire('click');assert.equal(regular.hidden,true);assert.equal(settled.hidden,true);await button(root,'All rides').fire('click');assert.equal(regular.hidden,false);assert.equal(settled.hidden,false);assert.ok(target.contains(review))}finally{dispose();delete globalThis.__brcUnifiedDispatchRelease}
});
