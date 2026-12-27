import {DatabaseSync} from 'node:sqlite';
import {BookingCoordinator} from './booking-coordinator.mjs';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
const setup=()=>{
 const db=new DatabaseSync(':memory:');
 let nesting=0;
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);return {toArray:()=>stmt.columns().length?stmt.all(...args):[] , ...(!stmt.columns().length?(stmt.run(...args),{}):{})}}},transactionSync(fn){const root=nesting++===0;if(root)db.exec('BEGIN');try{const r=fn();if(root)db.exec('COMMIT');return r}catch(e){if(root)db.exec('ROLLBACK');throw e}finally{nesting--}}};
 const c=new BookingCoordinator({storage},{});
 const now=Date.now(), t=60000, owner={role:'owner',id:'owner1'};
 const window={startMs:now,endMs:now+30*t,bufferMs:15*t};
 const command=(id,action,input={},expectedRevision=0)=>({id,action,input,expectedRevision,commandId:id+'-'+action});
 const reserve=(id,opts={})=>storage.transactionSync(()=>c.commit(command(id,'standard_reserve',{...window,...opts}),now));
 const finish=(id)=>{assert.equal(storage.transactionSync(()=>c.commit(command(id,'standard_start',{},1),now)).ok,true);assert.equal(storage.transactionSync(()=>c.commit(command(id,'standard_finish',{},2),now+1000)).ok,true)};
 const state=id=>storage.sql.exec('SELECT state FROM reservations WHERE id=?',id).toArray()[0]?.state;
 const manual=(id,type='ASAP',source='MANUAL')=>{const b={id,rider:{riderId:null},type,status:'REQUESTED',source};if(source==='MANUAL')assert.equal(c.standardRiders.createManual(owner,null,'a'.repeat(64),b).status,'requested');else storage.sql.exec('INSERT INTO standard_rider_records VALUES (?,?,?,?,?,?)',id,'unassigned','other:'+id,'a'.repeat(64),1,JSON.stringify(b))};
 const accept=(id,approve=false,actor=owner)=>c.standardRiders.transitionDriver(actor,{id,expectedRevision:1,commandId:id+'-accept-'+approve,status:'ACCEPTED',window:{...window,startMs:now+2000},...(approve?{bufferOverride:true}:{})},now+2000);
 const pickup=id=>c.standardRiders.transitionDriver(owner,{id,expectedRevision:2,commandId:id+'-pickup',status:'PICKED_UP'},now+3000);
 return {c,storage,now,t,owner,window,reserve,finish,state,manual,accept,pickup};
};
test('manual ASAP accepts and picks up immediately following completed standard',()=>{const s=setup();assert.equal(s.reserve('prior').ok,true);s.finish('prior');assert.equal(s.state('prior'),'buffer');s.manual('next');assert.equal(s.accept('next').status,'buffer_override_required');assert.equal(s.state('prior'),'buffer');assert.equal(s.accept('next',true).status,'updated');assert.equal(s.state('prior'),undefined);assert.equal(s.pickup('next').status,'updated');assert.equal(s.state('next'),'active');});
test('manual scheduled ride retains standard buffer unless explicitly approved',()=>{const s=setup();s.reserve('prior');s.finish('prior');s.manual('next','RESERVATION');assert.equal(s.accept('next').status,'buffer_override_required');assert.equal(s.state('prior'),'buffer')});
test('non-manual request retains buffer until owner approval',()=>{const s=setup();s.reserve('prior');s.finish('prior');s.manual('next','ASAP','RIDER');assert.equal(s.accept('next').status,'buffer_override_required');assert.equal(s.state('prior'),'buffer')});
test('active prior ride remains protected',()=>{const s=setup();s.reserve('prior');assert.equal(s.c.commit({id:'prior',action:'standard_start',expectedRevision:1,commandId:'start'},s.now).ok,true);s.manual('next');assert.equal(s.accept('next',true).status,'conflict');assert.equal(s.state('prior'),'active')});
test('excursion buffer remains protected',()=>{const s=setup();s.storage.sql.exec('INSERT INTO reservations VALUES (?,?,?,?,?,?)','ex',s.now,s.now+15*s.t,'buffer',null,15*s.t);s.storage.sql.exec('INSERT INTO booking_state VALUES (?,?,?)','ex',1,JSON.stringify({id:'ex',kind:'excursion',status:'completed'}));s.manual('next');assert.equal(s.accept('next',true).status,'conflict');assert.equal(s.state('ex'),'buffer')});
test('conflicting confirmed future ride does not consume completed buffer',()=>{const s=setup();s.reserve('prior');s.finish('prior');assert.equal(s.reserve('future',{startMs:s.now+20*s.t,endMs:s.now+50*s.t}).ok,true);s.manual('next');assert.equal(s.accept('next',true).status,'conflict');assert.equal(s.state('prior'),'buffer');assert.equal(s.state('future'),'confirmed')});
test('aborted or unmatched buffer is not consumed',()=>{const s=setup();for(const [id,status] of [['aborted','cancelled'],['unknown',null]]){s.storage.sql.exec('INSERT INTO reservations VALUES (?,?,?,?,?,?)',id,s.now,s.now+15*s.t,'buffer',null,15*s.t);if(status)s.storage.sql.exec('INSERT INTO booking_state VALUES (?,?,?)',id,1,JSON.stringify({id,kind:'standard',status}))}s.manual('next');assert.equal(s.accept('next',true).status,'conflict');assert.equal(s.state('aborted'),'buffer');assert.equal(s.state('unknown'),'buffer')});

test('non-owner cannot override',()=>{const s=setup();s.reserve('prior');s.finish('prior');s.manual('next');assert.equal(s.accept('next',true,{id:'driver1',role:'driver'}).status,'conflict');assert.equal(s.state('prior'),'buffer')});
test('untrusted direct coordinator command cannot override',()=>{const s=setup();s.reserve('prior');s.finish('prior');assert.equal(s.reserve('next',{bufferOverride:true}).ok,false);assert.equal(s.state('prior'),'buffer')});
test('normal acceptance without approval works with no buffer',()=>{const s=setup();s.manual('next');assert.equal(s.accept('next').status,'updated')});
import {createStandardDriverBookingHost} from './secure-standard-driver-host.mjs';
import {createPrivateDispatchWriteHost} from './private-dispatch-write.mjs';
import {createSecureDriverBookingClient} from './secure-driver-booking-client.mjs';
const origin='https://example.com';
test('authenticated host returns exact approval-required code and accepts explicit approval via private write host',async()=>{
 const s=setup();s.reserve('prior');s.finish('prior');s.manual('next');
 // The host calls the coordinator's authenticated methods; use the local clock.
 const host=createStandardDriverBookingHost({origin,authenticate:async()=>s.owner,coordinator:{readDriverStandard:(a,id)=>s.c.standardRiders.readDriver(a,id),listDriverStandard:a=>s.c.standardRiders.listDriver(a),transitionDriverStandard:(a,c)=>s.c.standardRiders.transitionDriver(a,c,s.now+2000)},resolveWindow:async()=>({...s.window,startMs:s.now+2000}),isReady:()=>true,clock:()=>s.now+2000});
 const write=createPrivateDispatchWriteHost({origin,isReady:()=>true,manual:()=>{},edit:()=>{},transition:host});
 const send=(payload)=>write(new Request('https://bigred-bookings.bigredtransportation.workers.dev/api/driver/bookings/next',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'transition',expectedRevision:1,commandId:'accept-'+!!payload.bufferOverride,status:'ACCEPTED',...payload})}),{});
 let r=await send({});assert.equal(r.status,409);assert.equal((await r.json()).code,'BUFFER_OVERRIDE_REQUIRED');assert.equal(s.state('prior'),'buffer');
 r=await send({bufferOverride:true});assert.equal(r.status,200);assert.equal(s.state('prior'),undefined);
});
test('client prompts only on exact buffer conflict and emits explicit revision-bound approval',async()=>{
 const writes=[];let approved=0,seq=0;
 const client=createSecureDriverBookingClient({randomId:()=>String(++seq),confirmBufferOverride:()=>{approved++;return true},fetcher:async(url,opts)=>{if(!opts.method)return Response.json({bookings:[{revision:1,booking:{id:'next',status:'REQUESTED'}}]});const b=JSON.parse(opts.body);writes.push(b);return b.bufferOverride?Response.json({ok:true,revision:2}):Response.json({code:'BUFFER_OVERRIDE_REQUIRED'},{status:409})}});
 await client.list();await client.update('next','ACCEPTED','cash');assert.equal(approved,1);assert.equal(writes.length,2);assert.equal(writes[0].bufferOverride,undefined);assert.equal(writes[1].bufferOverride,true);assert.equal(writes[1].expectedRevision,1);assert.notEqual(writes[0].commandId,writes[1].commandId);
});
test('client decline leaves buffer intact and does not retry',async()=>{
 let writes=0;
 const client=createSecureDriverBookingClient({randomId:()=>String(writes),confirmBufferOverride:()=>false,fetcher:async(url,opts)=>{if(!opts.method)return Response.json({bookings:[{revision:1,booking:{id:'next',status:'REQUESTED'}}]});writes++;return Response.json({code:'BUFFER_OVERRIDE_REQUIRED'},{status:409})}});
 await client.list();await assert.rejects(client.update('next','ACCEPTED','cash'),/declined/);assert.equal(writes,1);
});
test('client never prompts for unrelated dispatch conflicts',async()=>{
 let prompted=0,writes=0;
 const client=createSecureDriverBookingClient({randomId:()=>String(writes),confirmBufferOverride:()=>{prompted++;return true},fetcher:async(url,opts)=>{if(!opts.method)return Response.json({bookings:[{revision:1,booking:{id:'next',status:'REQUESTED'}}]});writes++;return Response.json({error:'dispatch conflict'},{status:409})}});
 await client.list();await assert.rejects(client.update('next','ACCEPTED','cash'));assert.equal(writes,1);assert.equal(prompted,0);
});
