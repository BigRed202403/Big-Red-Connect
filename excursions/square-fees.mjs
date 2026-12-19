// Provider-reported fees only; missing data is not zero. A snapshot replaces,
// rather than adds to, the previous cumulative provider fee list.
export function normalizeSquareFees(payment){
 const fees=payment?.processing_fee;
 if(!Array.isArray(fees)||fees.length===0)return null;
 let total=0;
 for(const f of fees){
  if(f?.amount_money?.currency!=='USD'||!Number.isSafeInteger(f.amount_money.amount)||!['INITIAL','ADJUSTMENT'].includes(f.type)||!Number.isFinite(Date.parse(f.effective_at)))throw Error('Invalid provider fee');
  total+=f.amount_money.amount;if(!Number.isSafeInteger(total))throw Error('Fee overflow');
 }
 return total;
}
export class SquareFeeLedger{
 constructor(storage){
  this.storage=storage;this.sql=storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS square_fee_snapshots (payment_id TEXT PRIMARY KEY, booking_id TEXT NOT NULL, purpose TEXT NOT NULL, provider_updated_ms INTEGER NOT NULL, fee_cents INTEGER NOT NULL)');
 }
 record({paymentId,bookingId,purpose,providerUpdatedMs,feeCents}){
  if(![paymentId,bookingId].every(x=>typeof x==='string'&&x.trim()&&x.length<=200)||!['reservation','balance'].includes(purpose)||!Number.isSafeInteger(providerUpdatedMs)||providerUpdatedMs<0||!Number.isSafeInteger(feeCents))throw Error('Invalid fee snapshot');
  return this.storage.transactionSync(()=>{
   const row=this.sql.exec('SELECT * FROM charge_intents WHERE booking_id=? AND purpose=?',bookingId,purpose).toArray()[0];
   const table=purpose==='reservation'?'hosted_checkout_intents':'hosted_balance_intents';
   const hosted=this.sql.exec(`SELECT state,payment_id FROM ${table} WHERE booking_id=?`,bookingId).toArray()[0];
   if(row&&hosted)throw Error('Conflicting payment channels');
   if(!(row?.state==='verified'&&row.reference===paymentId)&&!(hosted?.state==='verified'&&hosted.payment_id===paymentId))throw Error('Verified payment required');
   const old=this.sql.exec('SELECT * FROM square_fee_snapshots WHERE payment_id=?',paymentId).toArray()[0];
   if(old&&(old.booking_id!==bookingId||old.purpose!==purpose))throw Error('Fee ownership conflict');
   if(old&&old.provider_updated_ms>providerUpdatedMs)return false;
   if(old&&old.provider_updated_ms===providerUpdatedMs){if(old.fee_cents!==feeCents)throw Error('Conflicting provider snapshot');return false}
   this.sql.exec('INSERT INTO square_fee_snapshots VALUES (?,?,?,?,?) ON CONFLICT(payment_id) DO UPDATE SET provider_updated_ms=excluded.provider_updated_ms,fee_cents=excluded.fee_cents',paymentId,bookingId,purpose,providerUpdatedMs,feeCents);
   return true;
  });
 }
}
// Refresh only an already verified payment; no charge/refund operations.
export async function refreshSquareFee({ledger,intents,square,bookingId,purpose}){
 const row=intents.get(bookingId,purpose);
 if(row?.state!=='verified')throw Error('Verified payment required');
 const snapshot=await square.readProcessingFees(row.reference,row.intent);
 if(snapshot===null)return false;
 return ledger.record({paymentId:row.reference,bookingId,purpose,...snapshot});
}
