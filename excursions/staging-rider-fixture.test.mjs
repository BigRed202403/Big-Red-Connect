import test from 'node:test';
import assert from 'node:assert/strict';
import {handleStagingAdmin} from './staging-admin-host.mjs';
const origin='https://staging.example',base='/secure-admin/rider-fixture';
test('fixture enrollment requires independent gate, real owner context, exact origin and empty body; public rider gate remains false',async()=>{
 const maps=new Map();
 const ns={getByName(name){if(!maps.has(name))maps.set(name,new Map());const m=maps.get(name);return {async create(k,v){m.set(k,v)},async consume(k,t){const v=m.get(k);m.delete(k);return v?.expiresAt>t?v:null},async get(k){return m.get(k)??null},async delete(k){m.delete(k)}}}};
 let reservationCalls=0;
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_ACCESS_AUD:'aud',EXCURSION_OWNER_EMAIL:'owner@example.test',RIDER_PROOFS:ns,RIDER_SESSIONS:ns,RESERVATION_LOCK:{getByName(){return {async runFixtureReservation(action,owner,rider){reservationCalls++;assert.ok(['create','balance-create'].includes(action));assert.deepEqual(owner,{role:'owner',id:'owner@example.test'});assert.deepEqual(rider,{role:'rider',id:'brc-owner-sandbox-rider-v1'});return {status:'created',url:'https://sandbox.square.link/u/test'}},async fetch(u,o){const b=JSON.parse(o.body);assert.equal(b.id,'brc-owner-sandbox-excursion-v1');assert.equal(b.actor.id,'brc-owner-sandbox-rider-v1');return new Response(null,{status:404})}}}}};
 const ctx={access:{aud:'aud',getIdentity:async()=>({email:'owner@example.test'})}};
 const req=(a,body,from=origin,cookie)=>new Request(origin+base+'/'+a,{method:a==='payment'?'GET':'POST',headers:{Origin:from,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const call=(a,body,from,cookie)=>handleStagingAdmin(req(a,body,from,cookie),env,ctx);
 assert.equal((await handleStagingAdmin(req('enroll'),{...env,EXCURSION_RIDER_FIXTURE_ENABLED:'false'},ctx)).status,404);
 assert.equal((await handleStagingAdmin(req('enroll'),env,{})).status,403);
 assert.equal((await call('enroll',undefined,'https://evil.example')).status,403);
 assert.equal((await call('enroll',{riderId:'other'})).status,400);
 assert.equal((await call('payment')).status,401);
 assert.equal((await call('preview',{durationMinutes:120,passengers:2})).status,401);
 const issued=await call('enroll');assert.equal(issued.status,200);assert.equal(issued.headers.get('Cache-Control'),'no-store');
 const {proof}=await issued.json();assert.match(proof,/^[a-f0-9]{64}$/);
 const login=await call('session',{proof});assert.equal(login.status,200);assert.match(login.headers.get('Set-Cookie'),/Max-Age=900/);
 const cookie=login.headers.get('Set-Cookie').split(';')[0];
 const enabled={...env,EXCURSION_RIDER_RESERVATION_ENABLED:'true',EXCURSION_SQUARE_BOOKING_ENABLED:'true'};
 assert.equal((await call('reservation-create',undefined,origin,cookie)).status,404);
 assert.equal((await handleStagingAdmin(req('reservation-create'),enabled,ctx)).status,401);
 assert.equal((await handleStagingAdmin(req('reservation-create',{},origin,cookie),enabled,ctx)).status,400);
 assert.equal((await handleStagingAdmin(req('reservation-create',undefined,'https://evil.example',cookie),enabled,ctx)).status,403);
 assert.equal(reservationCalls,0);
 assert.equal((await handleStagingAdmin(req('reservation-create',undefined,origin,cookie),enabled,ctx)).status,200);assert.equal(reservationCalls,1);
 const balanceEnabled={...enabled,EXCURSION_RIDER_TRIP_SIMULATION_ENABLED:'true',EXCURSION_RIDER_BALANCE_ENABLED:'true',EXCURSION_SQUARE_BALANCE_ENABLED:'true'};
 assert.equal((await handleStagingAdmin(req('reservation-balance-create',undefined,origin,cookie),enabled,ctx)).status,404);
 assert.equal((await handleStagingAdmin(req('reservation-balance-create'),balanceEnabled,ctx)).status,401);
 assert.equal((await handleStagingAdmin(req('reservation-balance-create',{amount:1},origin,cookie),balanceEnabled,ctx)).status,400);
 assert.equal((await handleStagingAdmin(req('reservation-balance-create',undefined,'https://evil.example',cookie),balanceEnabled,ctx)).status,403);
 assert.equal((await handleStagingAdmin(req('reservation-balance-create',undefined,origin,cookie),balanceEnabled,{})).status,403);
 assert.equal(reservationCalls,1);
 assert.equal((await handleStagingAdmin(req('reservation-balance-create',undefined,origin,cookie),balanceEnabled,ctx)).status,200);assert.equal(reservationCalls,2);
 assert.equal((await call('session',{proof})).status,401);
 assert.equal((await call('payment',undefined,origin,cookie)).status,404);
 const preview=await call('preview',{durationMinutes:120,passengers:2},origin,cookie);assert.equal(preview.status,200);const v=await preview.json();assert.equal(v.estimatedTotalCents,12000);assert.equal(v.estimatedAfterReservationCents,6000);assert.equal(v.bookingCreated,false);assert.equal(v.policyVersion,'2026-12-17');assert.equal(v.paymentCreated,false);
 assert.equal((await call('preview',{durationMinutes:120,passengers:2,pickupFeeCents:0},origin,cookie)).status,400);
 assert.equal((await call('preview',{durationMinutes:120,passengers:5},origin,cookie)).status,400);
 assert.equal((await call('preview',{durationMinutes:120,passengers:2},'https://evil.example',cookie)).status,403);
 assert.equal((await call('logout',undefined,origin,cookie)).status,200);
 assert.equal((await call('payment',undefined,origin,cookie)).status,401);
 assert.equal((await call('preview',{durationMinutes:120,passengers:2},origin,cookie)).status,401);
 assert.equal(env.EXCURSION_RIDER_ENABLED,'false');assert.ok([...maps.keys()].every(k=>k.startsWith('owner-fixture-')));
});

import {riderFixturePage} from './staging-rider-fixture-page.mjs';
test('fixture page requires owner and gate, renders no credentials and valid client script',async()=>{
 const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_RIDER_FIXTURE_ENABLED:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_ACCESS_AUD:'aud',EXCURSION_OWNER_EMAIL:'owner@example.test'};
 const ctx={access:{aud:'aud',getIdentity:async()=>({email:'owner@example.test'})}};
 const req=()=>new Request(origin+base);
 assert.equal((await handleStagingAdmin(req(),env,{})).status,403);
 assert.equal((await handleStagingAdmin(req(),{...env,EXCURSION_RIDER_FIXTURE_ENABLED:'false'},ctx)).status,404);
 assert.equal((await handleStagingAdmin(new Request(origin+base,{method:'POST'}),env,ctx)).status,405);
 const r=await handleStagingAdmin(req(),env,ctx);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.match(r.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
 const html=await r.text();assert.match(html,/Create test credential/);assert.match(html,/Sign out/);assert.match(html,/Calculate estimate/);assert.match(html,/id="ack" disabled/);assert.match(html,/data-action="request" disabled/);assert.match(html,/acknowledged:true/);assert.match(html,/id="preview-result" hidden/);assert.match(html,/Actual pickup fee and high-demand minimum require driver review/);assert.doesNotMatch(html,/owner@example|localStorage|sessionStorage/);
 const script=html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1];assert.doesNotThrow(()=>new Function(script));
});

test('mobile request controls require current estimate and acknowledgement; logout clears stale state',async()=>{
 const html=await riderFixturePage().text();
 const script=html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1].replace("state();run('payment');","state();return {run,state};");
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{value:id==='duration'?'120':'2',checked:false,hidden:false,disabled:false,textContent:'',events:{},addEventListener(k,fn){this.events[k]=fn},replaceChildren(){},append(){}});return nodes.get(id)};
 const buttons=['enroll','session','payment','logout','preview','request'].map(action=>({...node(action),dataset:{action}}));
 const document={getElementById:node,querySelectorAll:()=>buttons,createElement:()=>({})};
 let logged=true,requests=0;const fetch=async(url,options)=>{
 const action=url.split('/').at(-1);
 if(action==='payment')return Response.json({status:'paid'},{status:logged?200:401});
 if(action==='preview')return Response.json({bookingCreated:false,paymentCreated:false,scenario:'standard_minimum_no_pickup_fee',policyVersion:'2026-12-17',terms:['terms']});
 if(action==='request'){requests++;assert.deepEqual(JSON.parse(options.body),{durationMinutes:135,passengers:2,policyVersion:'2026-12-17',acknowledged:true});return Response.json({status:'requested',bookingStatus:'requested',paymentCreated:false})}
 if(action==='logout'){logged=false;return Response.json({ok:true})}throw Error('unexpected');
 };
 const ui=new Function('document','fetch',script)(document,fetch),submit=buttons.find(b=>b.dataset.action==='request');
 await ui.run('payment');assert.equal(submit.disabled,true);
 await ui.run('preview');assert.equal(submit.disabled,true);
 node('ack').checked=true;node('ack').events.change();assert.equal(submit.disabled,false);
 node('duration').value='135';node('duration').events.change();assert.equal(submit.disabled,true);assert.equal(node('ack').checked,false);
 await ui.run('preview');node('ack').checked=true;node('ack').events.change();await ui.run('request');assert.equal(requests,1);assert.equal(submit.disabled,true);
 await ui.run('request');assert.equal(requests,1);await ui.run('logout');assert.equal(node('ack').checked,false);assert.equal(node('preview').hidden,true);assert.equal(node('request-status').textContent,'');assert.equal(submit.disabled,true);
});

test('enabled reservation UI renders safe link and controls, disabled default omits panel',async()=>{const html=await riderFixturePage(true).text();assert.match(html,/Verify simulated payment/);assert.match(html,/rel="noopener noreferrer"/);assert.match(html,/Do not enter real card/);assert.doesNotThrow(()=>new Function(html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1]));assert.doesNotMatch(await riderFixturePage().text(),/id="reservation-panel"/)});

test('confirmed rider summary displays schedule and estimates, hides form and payment controls, and clears on logout',async()=>{
 const html=await riderFixturePage(true).text();
 assert.ok(html.indexOf('id="reservation-panel"')<html.indexOf('id="details"'));
 const script=html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1].replace("state();run('payment');","state();return {run,state};");
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,hidden:false,disabled:false,textContent:'',addEventListener(){},removeAttribute(){}});return nodes.get(id)};
 const actions=['enroll','session','payment','logout','preview','request','reservation-status','reservation-create','reservation-recover','reservation-reconcile'];
 const buttons=actions.map(action=>({...node(action),dataset:{action}})),button=a=>buttons.find(b=>b.dataset.action===a);
 let signed=true,mutations=0;
 const fetch=async(url,options)=>{
  const action=url.split('/').at(-1);if(action==='payment')return Response.json({status:'paid'},{status:signed?200:401});
  if(action==='logout'){signed=false;return Response.json({ok:true})}
  if(action==='reservation-status'){assert.equal(options.method,'GET');return Response.json({status:'ready',bookingStatus:'confirmed',paidCents:6000,reservationCents:6000,allowed:['reconcile'],summary:{pickupMs:1797784380000,durationMinutes:120,passengers:2,estimatedTotalCents:12000,estimatedRemainingCents:6000}})}
  mutations++;throw Error('unexpected action')
 };
 const ui=new Function('document','fetch',script)({getElementById:node,querySelectorAll:()=>buttons},fetch);
 await ui.run('payment');
 assert.equal(node('confirmed-summary').hidden,false);assert.equal(node('confirmed-duration').textContent,'120 minutes');assert.equal(node('confirmed-passengers').textContent,'2');assert.equal(node('confirmed-total').textContent,'$120.00');assert.equal(node('confirmed-remaining').textContent,'$60.00');
 assert.equal(node('preview').hidden,true);for(const a of ['create','recover','reconcile'])assert.equal(button('reservation-'+a).disabled,true);
 await ui.run('reservation-status');assert.equal(mutations,0);
 await ui.run('logout');assert.equal(node('confirmed-summary').hidden,true);assert.equal(node('confirmed-total').textContent,'');assert.equal(node('reservation-panel').hidden,true);
});

test('balance UI presents final amount, Sandbox link and paid receipt status, no repeated collection after settlement',async()=>{
 const html=await riderFixturePage(true,true).text();assert.match(html,/Open final balance payment/);assert.doesNotMatch(await riderFixturePage(true).text(),/id="balance-panel"/);
 const script=html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1].replace("state();run('payment');","state();return {run,state};");
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,hidden:false,disabled:false,textContent:'',addEventListener(){},removeAttribute(k){delete this[k]}});return nodes.get(id)};
 const actions=['enroll','session','payment','logout','preview','request','reservation-status','reservation-create','reservation-recover','reservation-reconcile','reservation-balance-create','reservation-balance-recover','reservation-balance-reconcile'];
 const buttons=actions.map(action=>({...node(action),dataset:{action}})),button=a=>buttons.find(b=>b.dataset.action===a);
 let paid=false,signed=true,created=false,calls=0;
 const view=()=>({bookingStatus:paid?'completed':'awaiting_balance',paidCents:paid?12000:6000,reservationCents:6000,allowed:[],trip:{elapsedMinutes:120,fareCents:12000,balanceCents:paid?0:6000},balance:{totalCents:12000,receivedCents:paid?12000:6000,balanceDueCents:paid?0:6000,receiptAvailable:paid,allowed:paid?[]:created?['create','reconcile']:['create']}});
 const fetch=async(url,options)=>{
  const action=url.split('/').at(-1);
  if(action==='payment')return Response.json({status:'paid'},{status:signed?200:401});
  if(action==='logout'){signed=false;return Response.json({ok:true})}
  if(action==='reservation-status'){assert.equal(options.method,'GET');return Response.json({status:'ready',...view()})}
  assert.equal(options.method,'POST');assert.equal(options.body,undefined);calls++;
  if(action==='reservation-balance-create'){created=true;return Response.json({status:'created',url:'https://sandbox.square.link/u/balance',...view()})}
  if(action==='reservation-balance-reconcile'){paid=true;return Response.json({status:'settled',...view()})}
  throw Error('unexpected action');
 };
 const ui=new Function('document','fetch',script)({getElementById:node,querySelectorAll:()=>buttons},fetch);
 await ui.run('payment');assert.equal(node('balance-panel').hidden,false);assert.equal(node('balance-due').textContent,'$60.00');assert.equal(button('reservation-balance-create').disabled,false);assert.equal(button('reservation-create').disabled,true);assert.equal(calls,0);
 await ui.run('reservation-balance-create');assert.equal(node('balance-link').href,'https://sandbox.square.link/u/balance');assert.equal(node('balance-link').hidden,false);
 await ui.run('reservation-balance-reconcile');assert.equal(node('balance-due').textContent,'$0.00');assert.equal(node('balance-received').textContent,'$120.00');assert.match(node('balance-receipt').textContent,/Available/);assert.equal(node('balance-link').hidden,true);assert.equal(button('reservation-balance-create').disabled,true);assert.equal(button('reservation-balance-reconcile').disabled,true);assert.equal(calls,2);
 await ui.run('logout');assert.equal(node('balance-panel').hidden,true);assert.equal(node('balance-receipt').textContent,'');
});
