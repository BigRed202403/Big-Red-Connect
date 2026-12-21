import test from 'node:test';
import assert from 'node:assert/strict';
import {mountRiderExcursions,attachExcursionAddressAutocomplete} from './permanent-excursion-panel.mjs';
class El{
 constructor(tag,doc){this.tag=tag;this.ownerDocument=doc;this.children=[];this.events={};this.attrs={};this.value='';this.textContent='';this.classList={add:()=>{}}}
 append(...children){this.children.push(...children)}
 replaceChildren(...children){this.children=children}
 get childElementCount(){return this.children.length}
 get options(){return this.children}
 setAttribute(k,v){this.attrs[k]=v}
 addEventListener(k,f){(this.events[k]??=[]).push(f)}
 async fire(k,target=this){for(const f of this.events[k]??[])await f({target,preventDefault(){}})}
 checkValidity(){return true}
 reportValidity(){return true}
}
const doc={createElement:t=>new El(t,doc),createTextNode:t=>({textContent:t,children:[]})};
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
 named(form,'pickup').value='Example A';named(form,'dropoff').value='Example B';
 const helperInputs=all(form).filter(e=>e.type==='number');helperInputs[0].value='60';helperInputs[1].value='75';await button(form,'Use suggested duration').fire('click');assert.equal(duration.value,'135');
 await button(form,'Calculate estimate').fire('click');const quote=JSON.parse(calls.at(-1)[1]);assert.equal(quote.draft.durationMinutes,135);assert.equal(quote.draft.itinerary.venueId,'yukon');assert.equal(quote.draft.passengers,1);
 const submit=button(form,'Submit request'),check=all(form).find(e=>e.type==='checkbox');assert.equal(submit.disabled,true);check.checked=true;await form.fire('input',check);assert.equal(submit.disabled,false);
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
 named(form,'pickup').value='A';named(form,'dropoff').value='D';stops.value='B';await button(form,'Add another stop').fire('click');stop2.value='C';await button(form,'Estimate driving time').fire('click');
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
 widgets[0].place={formatted_address:'123 Example Street',place_id:'test'};widgets[0].select();assert.equal(pickup.value,'123 Example Street');dropoff.value='Example dropoff';
 await stop.fire('focus');widgets[1].place={formatted_address:'456 Example Street',place_id:'stop'};widgets[1].select();await button(form,'Estimate driving time').fire('click');
 assert.equal(drive.value,'40');assert.deepEqual(JSON.parse(calls.at(-1)[1]),{pickup:'123 Example Street',dropoff:'Example dropoff',stops:['456 Example Street']});
 widgets[1].place={formatted_address:'789 Example Street',place_id:'next'};widgets[1].select();assert.equal(drive.value,'');
 widgets[0].place={name:'unresolved'};widgets[0].select();assert.equal(pickup.value,'123 Example Street');
});
test('unavailable Maps does not prevent manual address entry',async()=>{const input=new El('input',doc);input.value='Manual address';attachExcursionAddressAutocomplete(input,{loadPlaces:async()=>{throw Error('offline')}});await input.fire('focus');assert.equal(input.value,'Manual address')});
