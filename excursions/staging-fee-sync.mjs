import {FeeSync} from './fee-sync.mjs';
import {createSquareSandbox} from './square-sandbox.mjs';
import {auditEnabled} from './staging-reconciliation-audit.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
export const feeSyncEnabled=env=>auditEnabled(env)&&env.EXCURSION_SQUARE_FEE_SYNC_ENABLED==='true';
export function createStagingFeeRunner({env,ctx,coordinator,square}){
 let service,running;
 return async function run(now){
  if(!feeSyncEnabled(env)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString()||!Number.isSafeInteger(now)||now<0||now>Number.MAX_SAFE_INTEGER-86400000)throw Error('Unavailable');
  if(running)return running;
  const sql=coordinator.sql;
  sql.exec('CREATE TABLE IF NOT EXISTS fee_sync_checkpoint (id INTEGER PRIMARY KEY CHECK(id=1), last_ms INTEGER NOT NULL, summary TEXT NOT NULL)');
  const prior=sql.exec('SELECT last_ms,summary FROM fee_sync_checkpoint WHERE id=1').toArray()[0];
  if(prior&&now<=prior.last_ms)return JSON.parse(prior.summary);
  service??=new FeeSync({coordinator,square:square??createSquareSandbox({accessToken:env.SQUARE_SANDBOX_ACCESS_TOKEN,locationId:env.SQUARE_SANDBOX_LOCATION_ID,apiVersion:env.SQUARE_SANDBOX_API_VERSION,fetcher:(url,opts)=>{if(opts.method!=='GET')throw Error('Read only');return fetch(url,{...opts,redirect:'error'})}})});
  running=(async()=>{
   const result=await service.run({now,limit:10});
   const summary={...result,checkedAtMs:now};
   sql.exec('INSERT INTO fee_sync_checkpoint VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET last_ms=excluded.last_ms,summary=excluded.summary',now,JSON.stringify(summary));
   return summary;
  })();
  try{return await running}finally{running=null}
 };
}
export async function dispatchScheduledFees(env,now){
 if(!feeSyncEnabled(env))return {status:'disabled'};
 return env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY)).runScheduledFees(now);
}

export function readFeeCheckpoint({env,ctx,coordinator,actor}={}){
 if(!auditEnabled(env)||typeof env.EXCURSION_OWNER_EMAIL!=='string'||!env.EXCURSION_OWNER_EMAIL.trim()||actor?.role!=='owner'||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase()||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString())throw Error('Unavailable');
 if(!feeSyncEnabled(env))return {status:'disabled'};
 const sql=coordinator.sql;
 const exists=sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='fee_sync_checkpoint'").toArray()[0];
 const row=exists?sql.exec('SELECT summary FROM fee_sync_checkpoint WHERE id=1').toArray()[0]:null;
 if(!row)return {status:'awaiting_first_run'};
 const s=JSON.parse(row.summary);
 const resultsExist=sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='square_fee_check_results'").toArray()[0];
 const history=resultsExist?sql.exec("SELECT outcome,COUNT(*) AS n,MAX(checked_ms) AS last_ms FROM square_fee_check_results GROUP BY outcome").toArray():[];
 const historyCounts={updated:0,known:0,unavailable:0,failed:0};let lastAttemptMs=null;
 for(const r of history){if(Object.hasOwn(historyCounts,r.outcome)){historyCounts[r.outcome]=r.n;lastAttemptMs=Math.max(lastAttemptMs??0,r.last_ms)}}
 const scheduleExists=sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='square_fee_sync'").toArray()[0];
 const schedule=scheduleExists?sql.exec("SELECT COUNT(*) AS tracked,MIN(next_ms) AS next_ms,COALESCE(SUM(CASE WHEN failures>0 THEN 1 ELSE 0 END),0) AS backing_off FROM square_fee_sync").toArray()[0]:null;
 const retrySchedule=schedule?{tracked:schedule.tracked,nextEligibleMs:schedule.next_ms,backingOff:schedule.backing_off}:null;
 return {status:'executed',retrySchedule,...Object.fromEntries(['checked','updated','unchanged','failed','checkedAtMs'].map(k=>[k,s[k]])),historyCounts,lastAttemptMs};
}
