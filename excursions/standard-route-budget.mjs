// Private, coordinator-local request budget and short-lived verified route quote cache.
// Limits are deployment policy, not caller-selected; unset/zero means no network calls.
const manualOwner='rider-admin-manual';
const ownerId=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const day=ms=>new Date(ms).toISOString().slice(0,10);
export class StandardRouteBudget {
 constructor(storage,{dailyTotal=0,dailyPerRider=0,quoteTtlMs=300000,pendingTtlMs=45000}={}){
  if(!storage?.sql||typeof storage.transactionSync!=='function'||![dailyTotal,dailyPerRider,quoteTtlMs,pendingTtlMs].every(whole)||quoteTtlMs<1000||quoteTtlMs>600000||pendingTtlMs<1000||pendingTtlMs>120000)throw Error('Invalid route budget policy');
  Object.assign(this,{storage,sql:storage.sql,dailyTotal,dailyPerRider,quoteTtlMs,pendingTtlMs});
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_route_budget (day TEXT NOT NULL, rider_id TEXT NOT NULL, calls INTEGER NOT NULL, PRIMARY KEY(day,rider_id))');
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_route_quotes (rider_id TEXT NOT NULL, draft_hash TEXT NOT NULL, state TEXT NOT NULL, token TEXT NOT NULL, expires_ms INTEGER NOT NULL, body TEXT, PRIMARY KEY(rider_id,draft_hash))');
 }
 reserve(owner,calls,now=Date.now()){
  return this.#reserve(owner,calls,now,this.dailyPerRider);
 }
 // Only the authenticated owner-specific coordinator method may invoke this.
 // Retain the original bucket and the same atomic global limit. Reserve at
 // least one normal rider allowance from owner consumption when possible.
 reserveManualOwner(calls,now=Date.now()){
  if(![1,3].includes(calls))return false;
  const ownerCap=Math.max(this.dailyPerRider,this.dailyTotal-this.dailyPerRider);
  return this.#reserve(manualOwner,calls,now,ownerCap);
 }
 #reserve(owner,calls,now,perOwner){
  if(!ownerId(owner)||!whole(now)||![1,3].includes(calls)||this.dailyTotal<calls||this.dailyPerRider<calls)return false;
  const date=day(now);
  return this.storage.transactionSync(()=>{
   this.sql.exec('DELETE FROM standard_route_budget WHERE day<?',date);
   const total=this.sql.exec('SELECT COALESCE(SUM(calls),0) AS n FROM standard_route_budget WHERE day=?',date).toArray()[0].n;
   const current=this.sql.exec('SELECT calls FROM standard_route_budget WHERE day=? AND rider_id=?',date,owner).toArray()[0]?.calls||0;
   if(total+calls>this.dailyTotal||current+calls>perOwner)return false;
   this.sql.exec('INSERT INTO standard_route_budget VALUES (?,?,?) ON CONFLICT(day,rider_id) DO UPDATE SET calls=standard_route_budget.calls+excluded.calls',date,owner,calls);return true;
  });
 }
 begin(owner,key,now=Date.now()){
  if(!ownerId(owner)||!hash(key)||!whole(now))throw Error('Invalid quote cache request');
  return this.storage.transactionSync(()=>{
   this.sql.exec('DELETE FROM standard_route_quotes WHERE expires_ms<=?',now);
   const row=this.sql.exec('SELECT * FROM standard_route_quotes WHERE rider_id=? AND draft_hash=?',owner,key).toArray()[0];
   if(row)return row.state==='ready'?{state:'ready',quote:JSON.parse(row.body)}:{state:'pending'};
   const token=crypto.randomUUID();
   this.sql.exec("INSERT INTO standard_route_quotes VALUES (?,?,'pending',?,?,NULL)",owner,key,token,now+this.pendingTtlMs);
   return {state:'new',token};
  });
 }
 complete(owner,key,token,quote,now=Date.now()){
  if(!ownerId(owner)||!hash(key)||typeof token!=='string'||!whole(now)||quote?.verified!==true)throw Error('Invalid cached quote');
  const raw=JSON.stringify(quote);if(raw.length>16384)throw Error('Quote too large');
  return this.storage.transactionSync(()=>{
   const row=this.sql.exec('SELECT * FROM standard_route_quotes WHERE rider_id=? AND draft_hash=?',owner,key).toArray()[0];
   if(row?.state!=='pending'||row.token!==token||row.expires_ms<=now)return false;
   this.sql.exec("UPDATE standard_route_quotes SET state='ready',expires_ms=?,body=? WHERE rider_id=? AND draft_hash=?",now+this.quoteTtlMs,raw,owner,key);return true;
  });
 }
}
