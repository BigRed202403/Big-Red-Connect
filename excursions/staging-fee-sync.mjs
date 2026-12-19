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
