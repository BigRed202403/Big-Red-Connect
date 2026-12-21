import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {handleStagingManualExcursion,stagingManualObject,stagingManualActor,MANUAL_EXCURSION_FIXTURE_KEY,MANUAL_EXCURSION_FIXTURE_RIDER} from './staging-manual-excursion.mjs';
import {createManualExcursionClient} from './manual-excursion-client.mjs';
const origin='https://stage.example.test',actor={id:'owner@example.test',role:'owner'};
const draft=()=>({phone:'4055550100',pickupMs:Date.now()+86400000,durationMinutes:120,passengers:2,eventName:'Synthetic excursion',eventAddress:'Synthetic event address',pickup:'Synthetic pickup',stops:['Synthetic stop'],dropoff:'Synthetic dropoff',venueId:'custom'});
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const s=db.prepare(q);if(/^SELECT/i.test(q))return {toArray:()=>s.all(...args)};s.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const coordinator=new BookingCoordinator({storage},{EXCURSION_ENVIRONMENT:'staging',EXCURSION_MANUAL_OWNER_ENABLED:'true'});
 const calls=[];
 const env={EXCURSION_STAGING_ORIGIN:origin,EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_RIDER_ENABLED:'false',EXCURSION_MANUAL_OWNER_ENABLED:'true',EXCURSION_OWNER_EMAIL:actor.id,EXCURSION_ACCESS_AUD:'stage-audience',RESERVATION_LOCK:{idFromName:name=>name,getByName(name){assert.equal(name,MANUAL_EXCURSION_FIXTURE_KEY);return coordinator}}};
 const ctx={access:{aud:'stage-audience',getIdentity:async()=>({email:actor.id})},id:MANUAL_EXCURSION_FIXTURE_KEY};
 const fetcher=async(path,options)=>{calls.push(JSON.parse(options.body));assert.equal(path,'/secure-admin/excursions/manual');assert.equal(options.redirect,'error');return handleStagingManualExcursion(new Request(origin+path,{...options,headers:{...options.headers,Origin:origin}}),env,ctx)};
 const count=()=>db.prepare('SELECT count(*) AS n FROM booking_state').get().n;
 return {env,ctx,coordinator,fetcher,calls,count};
}
test('staged owner route + shared client create one synthetic pending request with linked ownership',async t=>{
 const f=fixture(t),client=createManualExcursionClient({fetcher:f.fetcher,randomId:()=> 'fixture-one'});
 client.setDraft(draft());
 assert.equal((await client.refreshQuote()).estimate.estimatedTotalCents,12000);
 await assert.rejects(client.submit(),/consent/);
 client.acceptConsent('written');
 const result=await client.submit();
 assert.equal(result.status,'requested');assert.equal(f.count(),1);
 const owned=f.coordinator.readOwnedContext(result.bookingId,{role:'rider',id:MANUAL_EXCURSION_FIXTURE_RIDER});
 assert.equal(owned.booking.paidCents,0);assert.equal(owned.booking.status,'requested');assert.equal(client.view().completed.bookingId,result.bookingId);
 await assert.rejects(client.submit(),/consent/);
});
test('stage fixture rejects production, public rider mode, wrong owner and real itinerary',async t=>{
 const f=fixture(t),d=draft(),request=()=>new Request(origin+'/secure-admin/excursions/manual',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'quote',draft:d})});
 assert.equal(stagingManualObject(f.ctx,f.env),true);
 assert.equal(stagingManualObject({...f.ctx,id:'shared-driver-lock'},f.env),false);
 assert.equal(stagingManualActor({role:'owner',id:'other@example.test'},f.env),false);
 assert.equal((await handleStagingManualExcursion(request(),{...f.env,EXCURSION_ENVIRONMENT:'production'},f.ctx)).status,404);
 assert.equal((await handleStagingManualExcursion(request(),{...f.env,EXCURSION_RIDER_ENABLED:'true'},f.ctx)).status,404);
 assert.equal((await handleStagingManualExcursion(request(),f.env,{access:{aud:'wrong',getIdentity:async()=>({email:actor.id})}})).status,401);
 d.pickup='Unreviewed real address';
 assert.equal((await handleStagingManualExcursion(request(),f.env,f.ctx)).status,503);
 assert.equal(f.count(),0);
});
test('common and excursion field changes revoke prior quote and acceptance',async t=>{
 const f=fixture(t),client=createManualExcursionClient({fetcher:f.fetcher});
 let d=draft();client.setDraft(d);
 for(const [field,value] of [['phone','4055550101'],['passengers',3],['pickupMs',d.pickupMs+60000],['durationMinutes',135],['eventName','Different'],['eventAddress','Different'],['pickup','Different'],['stops',[]],['dropoff','Different'],['venueId','fixture-high-demand']]){
  d=draft();client.setDraft(d);await client.refreshQuote();client.acceptConsent('verbal');
  client.setDraft({...d,[field]:value});assert.equal(client.view().estimate,null,field);assert.equal(client.view().consentAccepted,false,field);assert.equal(client.view().canCreate,false,field);
 }
 assert.equal(f.count(),0);
});
test('lost response after commit keeps original ID and deduplicates retry',async t=>{
 const f=fixture(t);let failed=false,ids=0;
 const client=createManualExcursionClient({fetcher:async(path,opts)=>{const r=await f.fetcher(path,opts);if(JSON.parse(opts.body).action==='create'&&!failed){failed=true;throw Error('response lost')}return r},randomId:()=> 'fixture-'+(++ids)});
 const d=draft();client.setDraft(d);await client.refreshQuote();client.acceptConsent('in_person');
 await assert.rejects(client.submit(),/response lost/);assert.equal(f.count(),1);assert.equal(client.view().needsRecovery,true);
 assert.throws(()=>client.setDraft({...d,passengers:4}),/Resolve/);assert.throws(()=>client.reset(),/Resolve/);
 const result=await client.retry();assert.equal(result.status,'requested');assert.equal(ids,1);assert.equal(f.count(),1);
 const submits=f.calls.filter(x=>x.action==='create');assert.deepEqual(submits[0],submits[1]);
});
test('high-demand quote is authoritative and unknown fixture phone cannot create',async t=>{
 const f=fixture(t),client=createManualExcursionClient({fetcher:f.fetcher});
 client.setDraft({...draft(),venueId:'fixture-high-demand',phone:'4055550101'});
 const quote=(await client.refreshQuote()).estimate;assert.equal(quote.minimumMinutes,120);assert.equal(quote.estimatedTotalCents,13000);
 client.acceptConsent('verbal');assert.equal((await client.submit()).status,'identity_review_required');assert.equal(f.count(),0);assert.equal(client.view().consentAccepted,false);
});
test('out-of-order quote cannot reauthorize changed draft',async()=>{
 let deliver;const client=createManualExcursionClient({fetcher:()=>new Promise(r=>deliver=r)});
 const d=draft();client.setDraft(d);const pending=client.refreshQuote();client.setDraft({...d,passengers:4});
 deliver(Response.json({status:'quote',estimate:{estimatedTotalCents:12000,pickupFeeCents:0,minimumMinutes:60,policyVersion:'2026-12-17',reservationCents:6000,hourlyCents:6000,estimatedAfterReservationCents:6000}}));
 assert.equal(await pending,null);assert.equal(client.view().estimate,null);assert.throws(()=>client.acceptConsent('verbal'),/Reviewed/);
});
