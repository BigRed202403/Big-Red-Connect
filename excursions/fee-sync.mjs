import {refreshSquareFee} from './square-fees.mjs';
// Explicit sandbox invocation only. No timers, live credentials or new costs.
export class FeeSync{
 constructor({coordinator,square}){
  this.c=coordinator;this.square=square;this.running=null;
  this.c.sql.exec('CREATE TABLE IF NOT EXISTS square_fee_sync (booking_id TEXT NOT NULL,purpose TEXT NOT NULL,next_ms INTEGER NOT NULL,failures INTEGER NOT NULL,PRIMARY KEY(booking_id,purpose))');
 }
 run({now=Date.now(),limit=25}={}){
  if(!Number.isSafeInteger(now)||now<0||now>Number.MAX_SAFE_INTEGER-86400000||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Invalid sync parameters');
  if(this.running)return this.running;
  this.running=this.drain(now,limit).finally(()=>{this.running=null});
  return this.running;
 }
 async drain(now,limit){
  const {sql}=this.c;
  const rows=sql.exec("SELECT i.booking_id,i.purpose,COALESCE(s.failures,0) AS failures FROM charge_intents i LEFT JOIN square_fee_sync s ON s.booking_id=i.booking_id AND s.purpose=i.purpose WHERE i.state='verified' AND COALESCE(s.next_ms,0)<=? ORDER BY COALESCE(s.next_ms,0),i.booking_id,i.purpose LIMIT ?",now,limit).toArray();
  const summary={checked:0,updated:0,unchanged:0,failed:0};
  for(const row of rows){
   let failures=0,delay=3600000;
   try{
    const updated=await refreshSquareFee({ledger:this.c.squareFees,intents:this.c.paymentIntents,square:this.square,bookingId:row.booking_id,purpose:row.purpose});
    summary[updated?'updated':'unchanged']++;
    const intent=this.c.paymentIntents.get(row.booking_id,row.purpose);
    const snapshot=sql.exec('SELECT payment_id FROM square_fee_snapshots WHERE payment_id=?',intent.reference).toArray()[0];
    // Revisit known fees daily for adjustments, missing fees hourly.
    if(snapshot)delay=86400000;
   }catch{
    summary.failed++;failures=Math.min(8,row.failures+1);delay=Math.min(86400000,300000*2**(failures-1));
   }
   sql.exec('INSERT INTO square_fee_sync VALUES (?,?,?,?) ON CONFLICT(booking_id,purpose) DO UPDATE SET next_ms=excluded.next_ms,failures=excluded.failures',row.booking_id,row.purpose,now+delay,failures);
   summary.checked++;
  }
  return summary;
 }
}
