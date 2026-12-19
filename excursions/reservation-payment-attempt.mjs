// Internal SQLite attempt journal. No raw card information or SDK tokens stored.
// A pending attempt must be reconciled, never replaced by a new blind attempt.
export class ReservationPaymentAttempts{
 constructor(storage,reservationGuard=()=>{}){
  this.reservationGuard=reservationGuard;
  this.storage=storage;this.sql=storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS reservation_payment_attempts (booking_id TEXT PRIMARY KEY,rider_id TEXT NOT NULL,attempt_id TEXT NOT NULL UNIQUE,state TEXT NOT NULL,card_id TEXT,consent_id TEXT,payment_ref TEXT)');
 }
 get(id){return this.sql.exec('SELECT * FROM reservation_payment_attempts WHERE booking_id=?',id).toArray()[0]||null}
 begin({bookingId,riderId,attemptId}){
  if(![bookingId,riderId,attemptId].every(x=>typeof x==='string'&&x.trim()&&x.length<=200))throw Error('Invalid attempt identity');
  return this.storage.transactionSync(()=>{
   this.reservationGuard(bookingId);
   const row=this.get(bookingId);
   if(row)throw Error('Existing reservation payment attempt; reconcile first');
   this.sql.exec("INSERT INTO reservation_payment_attempts VALUES (?,?,?,'started',NULL,NULL,NULL)",bookingId,riderId,attemptId);
   return this.get(bookingId);
  });
 }
 advance({bookingId,attemptId,from,to,value}){
  const transitions={started:['card_verified','card_id'],card_verified:['consent_recorded','consent_id'],consent_recorded:['payment_verified','payment_ref'],payment_verified:['confirmed',null]};
  const rule=transitions[from];
  if(!rule||rule[0]!==to||(rule[1]&&(typeof value!=='string'||!value.trim()||value.length>200)))throw Error('Invalid attempt transition');
  return this.storage.transactionSync(()=>{
   const row=this.get(bookingId);
   if(!row||row.attempt_id!==attemptId||row.state!==from)throw Error('Stale attempt transition');
   if(rule[1])this.sql.exec('UPDATE reservation_payment_attempts SET state=?, '+rule[1]+'=? WHERE booking_id=?',to,value,bookingId);
   else this.sql.exec('UPDATE reservation_payment_attempts SET state=? WHERE booking_id=?',to,bookingId);
   return this.get(bookingId);
  });
 }
}
