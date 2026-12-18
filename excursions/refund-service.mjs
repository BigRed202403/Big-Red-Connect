// Sandbox-only. The obligation must be read from authoritative booking records.
// Do not accept a rider or driver's supplied payment reference or refund amount.
export class RefundService{
 constructor({storage,square,loadObligation}){
  if(typeof loadObligation!=='function'||!square)throw Error('Trusted refund services required');
  this.storage=storage;this.sql=storage.sql;this.square=square;this.loadObligation=loadObligation;
  this.sql.exec('CREATE TABLE IF NOT EXISTS reservation_refunds (payment_id TEXT PRIMARY KEY, booking_id TEXT NOT NULL UNIQUE, refund_key TEXT NOT NULL UNIQUE, state TEXT NOT NULL, refund_ref TEXT UNIQUE)');
 }
 get(paymentId){return this.sql.exec('SELECT * FROM reservation_refunds WHERE payment_id=?',paymentId).toArray()[0]||null}
 async submit(bookingId){
  const obligation=await this.loadObligation(bookingId);
  if(obligation?.bookingId!==bookingId||obligation.amountCents!==6000||obligation.authorized!==true||typeof obligation.paymentId!=='string'||!obligation.paymentId.trim())throw Error('No authorized refund obligation');
  const {paymentId}=obligation;
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['brc-refund-v1',paymentId])));
  const key='brc-'+Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('').slice(0,40);
  const existing=this.storage.transactionSync(()=>{
   const row=this.get(paymentId);
   if(row){if(row.booking_id!==bookingId)throw Error('Refund identity mismatch');return row}
   this.sql.exec("INSERT INTO reservation_refunds VALUES (?,?,?,'submitted',NULL)",paymentId,bookingId,key);
   return null;
  });
  if(existing)return existing;
  const result=await this.square.refundReservation({paymentId,amountCents:6000,idempotencyKey:key,authorized:true});
  return this.record(paymentId,result);
 }
 record(paymentId,result){
  return this.storage.transactionSync(()=>{
   const row=this.get(paymentId);
   if(!row||result?.paymentId!==paymentId||result.amountCents!==6000||typeof result.reference!=='string'||!result.reference.trim()||!['PENDING','COMPLETED','FAILED','REJECTED'].includes(result.status)||result.verified!==(result.status==='COMPLETED'))throw Error('Invalid refund result');
   if(row.refund_ref&&row.refund_ref!==result.reference)throw Error('Conflicting refund reference');
   if(row.state==='COMPLETED'&&result.status!=='COMPLETED')throw Error('Refund state cannot regress');
   this.sql.exec('UPDATE reservation_refunds SET state=?, refund_ref=? WHERE payment_id=?',result.status,result.reference,paymentId);
   return this.get(paymentId);
  });
 }
 async reconcile(paymentId,refundId){
  const row=this.get(paymentId);
  if(!row||typeof refundId!=='string'||!refundId.trim()||(row.refund_ref&&row.refund_ref!==refundId))throw Error('No matching refund attempt');
  const result=await this.square.readRefund(refundId,{paymentId,amountCents:6000});
  return this.record(paymentId,result);
 }
}
