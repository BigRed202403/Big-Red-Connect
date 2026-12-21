import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {SharedPaymentStore} from './shared-payment-store.mjs';
function fixture(){
 const db=new DatabaseSync(':memory:');
 const storage={sql:{exec(q,...args){const s=db.prepare(q);return /^SELECT/i.test(q)?s.all(...args):s.run(...args)}},transactionSync(fn){db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}};
 return {storage,store:new SharedPaymentStore(storage)};
}
const command=(overrides={})=>({bookingId:'ride-a',commandId:'cmd-a',expectedRevision:0,terms:{fareCents:3500,reservationRequiredCents:1000},receipt:{method:'venmo',reference:'receipt-a',purpose:'reservation',amountCents:1000,verified:true},actorId:'owner',nowMs:100,...overrides});
test('persistent receipt, mixed tender and replay',()=>{const {store,storage}=fixture();const c=command();assert.equal(store.record(c).revision,1);const reopened=new SharedPaymentStore(storage);assert.equal(reopened.read('ride-a').receipts.length,1);assert.equal(reopened.record(c).replayed,true);const result=reopened.record(command({commandId:'cmd-b',expectedRevision:1,receipt:{method:'cash',reference:'receipt-b',purpose:'fare',amountCents:2500,verified:true}}));assert.equal(result.summary.balanceCents,0);assert.equal(result.revision,2)});
test('global receipt identity and conflicting command rejected',()=>{const {store}=fixture();store.record(command());assert.throws(()=>store.record(command({bookingId:'ride-b',commandId:'cmd-b'})),/already recorded/);assert.throws(()=>store.record(command({actorId:'other'})),/Command conflict/);assert.equal(store.read('ride-b').revision,0)});
test('stale revision and overpayment leave storage unchanged',()=>{const {store}=fixture();store.record(command());assert.throws(()=>store.record(command({commandId:'cmd-b'})),/Revision conflict/);assert.throws(()=>store.record(command({commandId:'cmd-c',expectedRevision:1,receipt:{method:'cash',reference:'receipt-c',purpose:'fare',amountCents:2501,verified:true}})),/exceeds/);assert.equal(store.read('ride-a').revision,1);assert.equal(store.read('ride-a').receipts.length,1)});
