// Private SQLite rate limiter. Bind all verification starts to ONE canonical
// coordinator instance. Inputs are trusted server-clock and keyed phone/client
// digests (not raw phones/IPs, headers, or caller-supplied identity).
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const minute=60000,hour=60*minute,day=24*hour;
export const PHONE_VERIFICATION_START_LIMITS=Object.freeze({
 phoneCooldownMs:minute,phoneWindowMs:15*minute,phoneMax:3,
 clientWindowMs:15*minute,clientMax:10,globalHourMax:30,globalDayMax:100
});
export class PhoneVerificationRateLimiter{
 constructor(ctx){
  this.storage=ctx.storage;this.sql=ctx.storage.sql;
  this.sql.exec("CREATE TABLE IF NOT EXISTS phone_verification_starts (id INTEGER PRIMARY KEY, phone_key TEXT NOT NULL, client_key TEXT NOT NULL, at_ms INTEGER NOT NULL)");
  this.sql.exec("CREATE INDEX IF NOT EXISTS phone_verification_starts_time ON phone_verification_starts(at_ms)");
  this.sql.exec("CREATE INDEX IF NOT EXISTS phone_verification_starts_phone ON phone_verification_starts(phone_key,at_ms)");
  this.sql.exec("CREATE INDEX IF NOT EXISTS phone_verification_starts_client ON phone_verification_starts(client_key,at_ms)");
  this.sql.exec("CREATE TABLE IF NOT EXISTS phone_verification_clock (id INTEGER PRIMARY KEY CHECK(id=1), last_ms INTEGER NOT NULL)");
 }
 async fetch(){return new Response('Not found',{status:404})}
 async reserve({phoneKey,clientKey,nowMs}={}){
  if(!digest(phoneKey)||!digest(clientKey)||!Number.isSafeInteger(nowMs)||nowMs<0)return false;
  const sql=this.sql,L=PHONE_VERIFICATION_START_LIMITS;
  return this.storage.transactionSync(()=>{
   const last=sql.exec("SELECT last_ms FROM phone_verification_clock WHERE id=1").toArray()[0]?.last_ms;
   if(last!==undefined&&nowMs<last)return false;
   sql.exec("INSERT INTO phone_verification_clock(id,last_ms) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_ms=excluded.last_ms",nowMs);
   // At most 100 successful reservations per rolling day. Prune at each
   // invocation; denied requests never add an event.
   sql.exec("DELETE FROM phone_verification_starts WHERE at_ms<=?",nowMs-day);
   const count=(q,...args)=>sql.exec(q,...args).toArray()[0].n;
   if(count("SELECT COUNT(*) AS n FROM phone_verification_starts WHERE phone_key=? AND at_ms>?",phoneKey,nowMs-L.phoneCooldownMs)>0)return false;
   if(count("SELECT COUNT(*) AS n FROM phone_verification_starts WHERE phone_key=? AND at_ms>?",phoneKey,nowMs-L.phoneWindowMs)>=L.phoneMax)return false;
   if(count("SELECT COUNT(*) AS n FROM phone_verification_starts WHERE client_key=? AND at_ms>?",clientKey,nowMs-L.clientWindowMs)>=L.clientMax)return false;
   if(count("SELECT COUNT(*) AS n FROM phone_verification_starts WHERE at_ms>?",nowMs-hour)>=L.globalHourMax)return false;
   if(count("SELECT COUNT(*) AS n FROM phone_verification_starts")>=L.globalDayMax)return false;
   // Reserve before the potentially billable provider call. If the response is
   // uncertain or fails, the allowance stays consumed; no credit/refund path.
   sql.exec("INSERT INTO phone_verification_starts(phone_key,client_key,at_ms) VALUES(?,?,?)",phoneKey,clientKey,nowMs);
   return true;
  });
 }
}
