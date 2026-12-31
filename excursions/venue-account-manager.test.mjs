import test from 'node:test';import assert from 'node:assert/strict';import {Script} from 'node:vm';
import {createVenueAccountManager,venueManagerPath} from './venue-account-manager.mjs';
import {createVenueAccountManagerHost} from './venue-account-manager-host.mjs';
import {privateVenueAccount} from './venue-owner-host.mjs';
const actor={role:'owner',id:'owner@fixture.test'},origin='https://example.test',now=1798696800000;
const pre={EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_VENUE_PREFLIGHT_ENABLED:'true',EXCURSION_VENUE_ACCOUNTS:JSON.stringify({existing:{active:false,termsConfirmed:false,customerId:'private-existing'}})};
const live={EXCURSION_ENVIRONMENT:'production',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_VENUE_BILLING_ENABLED:'true',BRC_VENUE_INTAKE_ENABLED:'true',EXCURSION_VENUE_BILLING_LIVE_ENABLED:'true',EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY:'synthetic-secret'};
const account=(id='fixture',patch={})=>({id,name:'Synthetic venue '+id,keyword:'FIXTURE '+id.toUpperCase(),representatives:[{name:'Synthetic requester',phone:'+15555550123'}],customerId:'customer-'+id,billingEmail:'test@example.test',fareApprovalThresholdCents:2500,requestersConfirmed:true,termsConfirmed:true,...patch});
function memory(){const records=new Map();let lock=Promise.resolve();return {records,get:async k=>records.get(k),put:async(k,v)=>records.set(k,v),transaction:fn=>{const next=lock.then(async()=>{const staged=new Map(records);const res=await fn({get:async k=>staged.get(k),put:async(k,v)=>staged.set(k,v)});records.clear();for(const [k,v] of staged)records.set(k,v);return res});lock=next.catch(()=>{});return next}}}
const verified={status:'permissions_verified',readVerified:true,writeScopesVerified:true,missingScopes:[]};
async function make(env=pre,storage=memory(),verifyPermissions=async()=>verified){const manager=await createVenueAccountManager({storage,keySecret:new Uint8Array(32).fill(7),env,verifyPermissions,now:()=>now});const cmd=(action,accountId='fixture',expectedRevision=0,extra={})=>manager.command(actor,{action,accountId,expectedRevision,...extra});return {manager,storage,cmd}}
const save=(cmd,a=account(),r=0)=>cmd('save',a.id,r,{account:a});
test('inactive default, legacy association, revision checks, privacy and provider verification with gates off',async()=>{
 const {manager,storage,cmd}=await make();const list=await manager.command(actor,{action:'list'});assert.equal(list.accounts[0].customerId,'private-existing');assert.equal(list.accounts[0].revision,0);
 assert.equal((await manager.command({role:'rider',id:'rider'},{action:'list'})).status,'unavailable');
 const result=await save(cmd);assert.equal(result.account.status,'draft');assert.equal(result.account.everActive,false);
 assert.equal((await save(cmd)).status,'conflict');assert.equal((await cmd('verify','fixture',1)).account.verifiedAt,now);
 assert.equal((await cmd('activate','fixture',2,{explicitActivation:true})).status,'activation_pending');
 assert.equal(await manager.sponsorship('fixture',1000),null);
 assert.doesNotMatch(JSON.stringify([...storage.records]),/Synthetic requester|5555550123|customer-fixture|FIXTURE FIXTURE|test@example.test/);
 assert.equal(storage.records.size,3); // state plus two immutable encrypted audit records
 const reloaded=await make(pre,storage);assert.equal((await reloaded.manager.command(actor,{action:'list'})).accounts.find(a=>a.id==='fixture').revision,2);
});
test('multi-venue isolation, collisions, reserved keyword and duplicate customer rejection',async()=>{
 const {cmd,manager}=await make();
 assert.equal((await save(cmd)).status,'ok');
 for(const a of [account('two',{keyword:'RED'}),account('two',{keyword:'RED VIP'}),account('two',{keyword:'FIXTURE FIXTURE EXTRA'}),account('two',{keyword:'BRC VERIFY'}),account('two',{customerId:'customer-fixture'}),account('two',{representatives:[{name:'A',phone:'5555550123'}]})])assert.equal((await save(cmd,a)).status,'review_required');
 assert.equal((await save(cmd,account('two'))).status,'ok');assert.equal((await manager.command(actor,{action:'list'})).accounts.filter(x=>x.revision===1).length,2);
});
test('activation, suspension, historical billing mapping and retired-keyword isolation',async()=>{
 const {cmd,manager}=await make(live);
 await save(cmd);await cmd('verify','fixture',1);assert.equal((await cmd('activate','fixture',2,{explicitActivation:true})).account.status,'active');
 await save(cmd,account('two'));await cmd('verify','two',1);await cmd('activate','two',2,{explicitActivation:true});
 const event={id:'ACfixture',eventAt:now,text:'FIXTURE FIXTURE: ride',phone:'+15555550123'};
 assert.equal((await manager.classify(event)).kind,'inquiry');assert.equal((await manager.classify({...event,phone:'+15555550124'})).kind,'blocked');assert.equal((await manager.classify({...event,text:'RED'})).kind,'ordinary');
 assert.equal(await manager.sponsorship('fixture',2501),null);assert.deepEqual(await manager.sponsorship('fixture',2501,true),{id:'fixture',active:true,activatedAt:now});assert.deepEqual(await manager.sponsorship('fixture',2500),{id:'fixture',active:true,activatedAt:now});
 assert.equal((await save(cmd,account(),3)).status,'review_required');
 assert.equal((await cmd('suspend','fixture',3)).account.status,'suspended');assert.equal((await manager.classify(event)).kind,'blocked');
 assert.equal((await manager.classify({...event,text:'FIXTURE TWO'})).kind,'inquiry');assert.equal(privateVenueAccount(await manager.billingEnv(),'fixture').customerId,'customer-fixture');
 assert.equal((await save(cmd,account('fixture',{customerId:'new-customer'}),4)).status,'review_required');
 assert.equal((await save(cmd,account('fixture',{keyword:'NEW FIXTURE'}),4)).account.status,'suspended');
 assert.equal((await manager.classify(event)).kind,'blocked');
 assert.equal((await save(cmd,account('three',{keyword:'FIXTURE FIXTURE'}))).status,'review_required');
 await cmd('verify','fixture',5);await cmd('activate','fixture',6,{explicitActivation:true});
 assert.equal((await manager.classify(event)).kind,'blocked');assert.equal((await manager.classify({...event,text:'NEW FIXTURE'})).kind,'inquiry');
});
test('failed provider verification and concurrent stale edits never replace records',async()=>{
 const {cmd,manager}=await make(live,undefined,async()=>({...verified,missingScopes:['INVOICES_WRITE'],writeScopesVerified:false}));
 await save(cmd);assert.equal((await cmd('verify','fixture',1)).status,'verification_failed');
 assert.equal((await cmd('activate','fixture',1,{explicitActivation:true})).status,'activation_pending');
 const rs=await Promise.all([save(cmd,account('fixture',{name:'A'}),1),save(cmd,account('fixture',{name:'B'}),1)]);assert.deepEqual(rs.map(x=>x.status).sort(),['conflict','ok']);
 assert.equal((await manager.command(actor,{action:'list'})).accounts[0].revision,2);
});
test('manager refuses unauthenticated/cross-origin callers and serves private browser UI',async()=>{
 const calls=[];const host=a=>createVenueAccountManagerHost({origin,authenticate:async()=>a,dispatch:async(a,b)=>{calls.push(b);return {status:'ok',accounts:[]}}});
 const get=new Request(origin+venueManagerPath,{headers:{Accept:'text/html'}});
 assert.equal((await host(null)(get,pre)).status,401);assert.equal((await host(actor)(get,{})).status,404);
 const r=await host(actor)(get,pre),html=await r.text();assert.equal(r.status,200);assert.match(r.headers.get('Cache-Control'),/no-store/);assert.match(r.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);assert.doesNotMatch(html,/private-existing/);
 assert.doesNotThrow(()=>new Script(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]));
 const post=(from)=>new Request(origin+venueManagerPath,{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify({action:'list'})});
 assert.equal((await host(actor)(post('https://evil.test'),pre)).status,404);assert.equal((await host(actor)(post(origin),pre)).status,200);assert.deepEqual(calls,[{action:'list'}]);
});

test('manual requester requires owner, live gates, active confirmed venue and exact registered phone',async()=>{
 const {manager,cmd}=await make(live);
 await save(cmd);
 assert.equal(await manager.manualRequester(actor,'fixture','+15555550123'),null);
 await cmd('verify','fixture',1);await cmd('activate','fixture',2,{explicitActivation:true});
 assert.deepEqual(await manager.manualRequester(actor,'fixture','+15555550123'),{id:'fixture',active:true,activatedAt:now,revision:3});
 for(const [who,id,phone] of [[{role:'rider',id:'rider'},'fixture','+15555550123'],[actor,'fixture','+15555550124'],[actor,'fixture','5555550123'],[actor,'unknown','+15555550123']])assert.equal(await manager.manualRequester(who,id,phone),null);
 await cmd('suspend','fixture',3);assert.equal(await manager.manualRequester(actor,'fixture','+15555550123'),null);
 const off=await make(pre);await save(off.cmd);assert.equal(await off.manager.manualRequester(actor,'fixture','+15555550123'),null);
});
