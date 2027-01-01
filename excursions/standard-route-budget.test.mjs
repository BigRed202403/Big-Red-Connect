import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {StandardRouteBudget} from './standard-route-budget.mjs';
const now=Date.parse('2026-01-01T00:00:00Z'),a='rider-a',b='rider-b',key='a'.repeat(64);
function fixture(t,options){const db=new DatabaseSync(':memory:');t.after(()=>db.close());const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};return new StandardRouteBudget(storage,options);}
test('route calls fail closed by default and obey global and rider daily caps',t=>{
 assert.equal(fixture(t).reserve(a,3,now),false);
 const budget=fixture(t,{dailyTotal:9,dailyPerRider:6});
 assert.equal(budget.reserve(a,3,now),true);assert.equal(budget.reserve(a,3,now),true);assert.equal(budget.reserve(a,3,now),false);
 assert.equal(budget.reserve(b,3,now),true);assert.equal(budget.reserve(b,3,now),false);
 assert.equal(budget.reserve(b,2,now),false);assert.equal(budget.reserve(b,3,now+86400000),true);
});
test('quote cache serializes same rider/draft and rejects cross-rider or expired completion',t=>{
 const budget=fixture(t);const first=budget.begin(a,key,now);assert.equal(first.state,'new');assert.deepEqual(budget.begin(a,key,now),{state:'pending'});
 const another=budget.begin(b,key,now);assert.notEqual(first.token,another.token);
 const quote={verified:true,estimateCents:2000};
 assert.equal(budget.complete(b,key,first.token,quote,now),false);
 assert.equal(budget.complete(a,key,first.token,quote,now+1),true);
 assert.deepEqual(budget.begin(a,key,now+2),{state:'ready',quote});
 assert.equal(budget.complete(b,key,another.token,quote,now+45001),false);
 assert.equal(budget.begin(a,key,now+300002).state,'new');
});

test('trusted manual owner may use remaining bounded allocation without lifting public or global cap',t=>{
 const owner='rider-admin-manual',budget=fixture(t,{dailyTotal:50,dailyPerRider:15});
 for(let i=0;i<5;i++)assert.equal(budget.reserve(owner,3,now),true);
 assert.equal(budget.reserve(owner,3,now),false);
 assert.equal(budget.reserveManualOwner(2,now),false);
 // Existing 15 calls are retained, not reset; owner can reserve six more
 // whole three-call quotes (33/35), leaving at least 15 global calls.
 for(let i=0;i<6;i++)assert.equal(budget.reserveManualOwner(3,now),true);
 assert.equal(budget.reserveManualOwner(3,now),false);
 for(let i=0;i<5;i++)assert.equal(budget.reserve(a,3,now),true);
 assert.equal(budget.reserve(a,1,now),false);
 assert.equal(budget.reserve(b,1,now),true);
 assert.equal(budget.reserve(b,1,now),true);
 assert.equal(budget.reserve(b,1,now),false);
 assert.equal(budget.reserveManualOwner(3,now),false);
 assert.equal(budget.reserveManualOwner(3,now+86400000),true);
 assert.equal(fixture(t,{dailyTotal:50,dailyPerRider:0}).reserveManualOwner(3,now),false);
 assert.equal(fixture(t,{dailyTotal:0,dailyPerRider:15}).reserveManualOwner(3,now),false);
});

test('same authenticated owner allowance includes one-call excursion pickup routes',t=>{
 const budget=fixture(t,{dailyTotal:50,dailyPerRider:15});
 for(let i=0;i<5;i++)assert.equal(budget.reserve('rider-admin-manual',3,now),true);
 assert.equal(budget.reserveManualOwner(1,now),true);
 for(let i=0;i<6;i++)assert.equal(budget.reserveManualOwner(3,now),true);
 assert.equal(budget.reserveManualOwner(1,now),true);
 assert.equal(budget.reserveManualOwner(1,now),false);
 assert.equal(budget.reserve('rider-public',3,now),true);
});
