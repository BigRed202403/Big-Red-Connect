import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {HostedCheckoutIntents} from './hosted-checkout-intents.mjs';
import {runHostedSmoke,SMOKE_NAME} from './staging-hosted-smoke.mjs';
import {handleStagingAdmin} from './staging-admin-host.mjs';
const origin='https://isolated.example';
const env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_RIDER_ENABLED:'false',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_SQUARE_HOSTED_SMOKE_ENABLED:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_OWNER_EMAIL:'owner@example.test',EXCURSION_ACCESS_AUD:'stage-aud',RESERVATION_LOCK:{idFromName:n=>n}};
const ctx={id:SMOKE_NAME};
const checkout={linkId:'link',orderId:'order',locationId:'location',url:'https://sandbox.square.link/u/test'};
function fixture(){
 const db=new DatabaseSync(':memory:');
 const storage={sql:{exec(q,...params){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...params)};s.run(...params);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 return new HostedCheckoutIntents(storage);
}
test('fixed smoke fixture persists one link and verifies independent receipt only',async()=>{
 const ledger=fixture();let creates=0,paid=false;
 const square={async createReservationLink(i){creates++;assert.equal(i.amountCents,6000);assert.equal(i.bookingId,SMOKE_NAME);return checkout},async inspectReservation(){return paid?{status:'paid',payment:{verified:true,method:'square',amountCents:6000,orderId:'order',linkId:'link',locationId:'location',reference:'payment'}}:{status:'unpaid_or_pending'}}};
 const run=action=>runHostedSmoke({env,ctx,ledger,square,action});
 assert.deepEqual(await run('inspect'),{status:'not_created'});
 assert.deepEqual(await run('create'),{status:'created',url:checkout.url});
 assert.deepEqual(await run('create'),{status:'created',url:checkout.url});
 assert.equal(creates,1);assert.deepEqual(await run('inspect'),{status:'pending'});
 paid=true;assert.deepEqual(await run('inspect'),{status:'verified'});assert.equal(ledger.get(SMOKE_NAME).state,'verified');
 assert.deepEqual(await run('create'),{status:'verified'});assert.equal(creates,1);
});
test('ambiguous creation is never repeated; recovery must be read-only',async()=>{
 const ledger=fixture();let creates=0,recoveries=0;
 const square={async createReservationLink(){creates++;throw Error('lost')},async recoverReservationLink(){recoveries++;return checkout}};
 const run=action=>runHostedSmoke({env,ctx,ledger,square,action});
 assert.equal((await run('create')).status,'review_required');assert.equal((await run('create')).status,'review_required');assert.equal(creates,1);
 assert.equal((await run('recover')).status,'created');assert.equal(recoveries,1);
});
test('DO rejects incorrect instance and disabled/production/rider-enabled gates',async()=>{
 const ledger=fixture();for(const e of [{...env,EXCURSION_ENVIRONMENT:'production'},{...env,EXCURSION_RIDER_ENABLED:'true'},{...env,EXCURSION_SQUARE_HOSTED_SMOKE_ENABLED:'false'}])await assert.rejects(runHostedSmoke({env:e,ctx,ledger,action:'create'}));
 await assert.rejects(runHostedSmoke({env,ctx:{id:'real-booking'},ledger,action:'create'}));
});
test('owner page is inert and posts cannot escape owner/environment/origin/fixed fixture checks',async()=>{
 let calls=0;const p='/secure-admin/square-hosted-smoke';
 const active={...env,RESERVATION_LOCK:{idFromName:n=>n,get(id){assert.equal(id,SMOKE_NAME);return {runHostedSmoke:async a=>{calls++;assert.equal(a,'create');return {status:'created',url:checkout.url}}}}}};
 const owner={access:{aud:'stage-aud',getIdentity:async()=>({email:'owner@example.test'})}};
 const req=(path,method='GET',from=origin,body)=>new Request(origin+path,{method,headers:{Origin:from},...(body===undefined?{}:{body})});
 for(const [r,e,c,status] of [[req(p),active,{},403],[req(p),{...active,EXCURSION_SQUARE_HOSTED_SMOKE_ENABLED:'false'},owner,404],[req(p+'-create','GET'),active,owner,405],[req(p+'-create?x=1','POST'),active,owner,404],[req(p+'-create','POST','https://evil.example'),active,owner,403],[req(p+'-create','POST',origin,'{}'),active,owner,400]])assert.equal((await handleStagingAdmin(r,e,c)).status,status);
 const page=await handleStagingAdmin(req(p),active,owner);assert.equal(page.status,200);const html=await page.text();assert.match(html,/No live funds/);assert.doesNotMatch(html,/owner@example.test/);assert.equal(calls,0);
 const script=html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];assert.doesNotThrow(()=>new Function(script));
 assert.equal((await handleStagingAdmin(req(p+'-create','POST'),active,owner)).status,200);assert.equal(calls,1);
});
