import {refreshSquareFee} from './square-fees.mjs';
// Explicit sandbox invocation only. No timers, live credentials or new costs.
export class FeeSync{
 constructor({coordinator,square}){
  this.c=coordinator;this.square=square;this.running=null;
  this.c.sql.exec('CREATE TABLE IF NOT EXISTS square_fee_check_results (booking_id TEXT NOT NULL,purpose TEXT NOT NULL,checked_ms INTEGER NOT NULL,outcome TEXT NOT NULL,PRIMARY KEY(booking_id,purpose))');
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
  const rows=sql.exec("SELECT i.booking_id,i.purpose,i.channel,COALESCE(s.failures,0) AS failures FROM (SELECT booking_id,purpose,state,'saved' AS channel FROM charge_intents UNION ALL SELECT booking_id,'reservation',state,'hosted' FROM hosted_checkout_intents UNION ALL SELECT booking_id,'balance',state,'hosted' FROM hosted_balance_intents) i LEFT JOIN square_fee_sync s ON s.booking_id=i.booking_id AND s.purpose=i.purpose WHERE i.state='verified' AND COALESCE(s.next_ms,0)<=? ORDER BY COALESCE(s.next_ms,0),i.booking_id,i.purpose LIMIT ?",now,limit).toArray();
  const summary={checked:0,updated:0,unchanged:0,failed:0};
  for(const row of rows){
   let failures=0,delay=3600000,outcome='failed';
   try{
    const saved=this.c.paymentIntents.get(row.booking_id,row.purpose);
    const hosted=(row.purpose==='reservation'?this.c.hostedCheckout:this.c.hostedBalance).get(row.booking_id);
    if(saved&&hosted)throw Error('Conflicting payment channels');
    let updated,reference;
    if(row.channel==='hosted'){
     if(hosted?.state!=='verified')throw Error('Verified hosted payment required');
     reference=hosted.paymentReference;
     const fee=await this.square.readHostedProcessingFees(reference,{orderId:hosted.checkout.orderId,locationId:hosted.checkout.locationId,amountCents:hosted.intent.amountCents});
     updated=fee!==null&&this.c.squareFees.record({paymentId:reference,bookingId:row.booking_id,purpose:row.purpose,...fee});
    }else{
     updated=await refreshSquareFee({ledger:this.c.squareFees,intents:this.c.paymentIntents,square:this.square,bookingId:row.booking_id,purpose:row.purpose});
     reference=saved.reference;
    }
    summary[updated?'updated':'unchanged']++;
    const snapshot=sql.exec('SELECT payment_id FROM square_fee_snapshots WHERE payment_id=?',reference).toArray()[0];
    // Revisit known fees daily for adjustments, missing fees hourly.
    if(snapshot)delay=86400000;
    outcome=updated?'updated':snapshot?'known':'unavailable';
   }catch{
    summary.failed++;failures=Math.min(8,row.failures+1);delay=Math.min(86400000,300000*2**(failures-1));
   }
   this.c.storage.transactionSync(()=>{
   sql.exec('INSERT INTO square_fee_check_results VALUES (?,?,?,?) ON CONFLICT(booking_id,purpose) DO UPDATE SET checked_ms=excluded.checked_ms,outcome=excluded.outcome',row.booking_id,row.purpose,now,outcome);
   sql.exec('INSERT INTO square_fee_sync VALUES (?,?,?,?) ON CONFLICT(booking_id,purpose) DO UPDATE SET next_ms=excluded.next_ms,failures=excluded.failures',row.booking_id,row.purpose,now+delay,failures);
   });
   summary.checked++;
  }
  return summary;
 }
}
