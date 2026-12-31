import test from 'node:test';
import assert from 'node:assert/strict';
import {assertUnusedLegacyPaymentReference as guard} from './legacy-payment-reference-guard.mjs';
const tables=['payment_references','reservation_payment_dispositions','standard_payment_settlements','excursion_balance_settlements','charge_intents','hosted_checkout_intents','hosted_balance_intents','shared_square_checkouts','shared_payment_refunds'];
test('legacy reference guard checks every existing payment table',()=>{const seen=[];guard({exec(q,r){if(q.includes('sqlite_master'))return [];assert.equal(r,'new-ref');seen.push(q.split(' FROM ')[1].split(' ')[0]);return []}},'new-ref');assert.deepEqual(seen,tables)});
test('reference in any legacy table blocks new collection',()=>{for(const table of tables)assert.throws(()=>guard({exec(q){return q.includes(' FROM '+table+' ')?[{booking_id:'other'}]:[]}},'used-ref'),/requires reconciliation/)});
test('invalid reference and database failure fail closed',()=>{assert.throws(()=>guard({exec(){throw Error('unexpected query')}},' '),/Invalid payment reference/);assert.throws(()=>guard({exec(){throw Error('database unavailable')}},'valid'),/database unavailable/)});

test('venue payment references reserved across channels',()=>{assert.throws(()=>guard({exec(q){return q.includes('sqlite_master')?[{name:'venue_invoice_payment_refs'}]:q.includes('FROM venue_invoice_payment_refs')?[{invoice_id:'invoice'}]:[]}},'used-ref'),/requires reconciliation/)});
