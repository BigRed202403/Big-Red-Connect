import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PhoneVerificationRateLimiter,PHONE_VERIFICATION_START_LIMITS as L} from './phone-verification-rate-limiter.mjs';
import {createVerifiedPhoneLogin} from './verified-phone-login.mjs';
const m=60000,h=60*m,d=24*h,base=d;
const key=n=>n.toString(16).padStart(64,'0');
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const storage={sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT\b/i.test(q))return {toArray:()=>stmt.all(...args)};stmt.run(...args);return {toArray:()=>[]}}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}};
 const limiter=new PhoneVerificationRateLimiter({storage});
 const reserve=(p,c,at)=>limiter.reserve({phoneKey:key(p),clientKey:key(c),nowMs:at});
 const count=()=>db.prepare('SELECT COUNT(*) AS n FROM phone_verification_starts').get().n;
 return {limiter,reserve,count,db};
}
test('phone cooldown and rolling limit cannot be evaded by changing clients',async t=>{
 const f=fixture(t);
 assert.equal(await f.reserve(1,1,base),true);
 assert.equal(await f.reserve(1,2,base+m-1),false);
 assert.equal(await f.reserve(1,2,base+m),true);
 assert.equal(await f.reserve(1,3,base+2*m),true);
 assert.equal(await f.reserve(1,4,base+3*m),false);
 assert.equal(await f.reserve(1,4,base+15*m),true);
 assert.equal(f.count(),4);
});
test('client rolling limit cannot be evaded by changing phone numbers',async t=>{
 const f=fixture(t);
 for(let i=0;i<L.clientMax;i++)assert.equal(await f.reserve(i,900,base),true);
 assert.equal(await f.reserve(999,900,base),false);
 assert.equal(await f.reserve(999,900,base+15*m),true);
});
test('concurrent starts share one global atomic hour allowance',async t=>{
 const f=fixture(t);
 const results=await Promise.all(Array.from({length:45},(_,i)=>f.reserve(i,100+i,base)));
 assert.equal(results.filter(Boolean).length,L.globalHourMax);
 assert.equal(f.count(),L.globalHourMax);
 assert.equal(await f.reserve(1000,1000,base+h-1),false);
 assert.equal(await f.reserve(1000,1000,base+h),true);
});
test('rolling daily cost cap holds across hourly resets and prunes expired metadata',async t=>{
 const f=fixture(t);
 for(let i=0;i<L.globalDayMax;i++)assert.equal(await f.reserve(i,1000+i,base+Math.floor(i/25)*h),true);
 assert.equal(await f.reserve(1000,2000,base+4*h),false);
 assert.equal(f.count(),L.globalDayMax);
 assert.equal(await f.reserve(1000,2000,base+d),true);
 assert.equal(f.count(),76); // first 25 expired at the exact day boundary
});
test('invalid identity keys, clock rollback and denied requests fail closed',async t=>{
 const f=fixture(t);
 assert.equal(await f.limiter.reserve({phoneKey:'4055550123',clientKey:key(1),nowMs:base}),false);
 assert.equal(await f.reserve(1,1,base),true);
 assert.equal(await f.reserve(2,2,base-1),false);
 assert.equal(f.count(),1);
 assert.equal((await f.limiter.fetch()).status,404);
});
test('actual login composition reserves before provider and does not retry a charged uncertain request',async t=>{
 const f=fixture(t);let starts=0;
 const login=await createVerifiedPhoneLogin({provider:{async start(){starts++;throw Error('unknown transport outcome')},async check(){throw Error('unused')}},challenges:{create(){},claim(){},complete(){}},limiter:f.limiter,resolveExistingRider(){throw Error('unused')},phoneKeySecret:new Uint8Array(32).fill(42),now:()=>base});
 await assert.rejects(login.begin({phone:'4055550123'},key(1)));
 await assert.rejects(login.begin({phone:'+14055550123'},key(2)));
 assert.equal(starts,1);assert.equal(f.count(),1);
 const raw=JSON.stringify(f.db.prepare('SELECT * FROM phone_verification_starts').all());
 assert.ok(!raw.includes('4055550123'));
});
