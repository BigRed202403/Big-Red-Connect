// Internal sandbox payment ledger. Never store raw card details or browser tokens.
// All input must be derived from trusted booking and consent records.
// Instantiate with the same SQLite storage as the authoritative coordinator.
const valid=(x,max=200)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
export class PaymentIntents{
 constructor(storage,{reservationGuard=()=>{},balanceGuard=()=>{},verifyGuard=()=>{}}={}){
  this.reservationGuard=reservationGuard;this.balanceGuard=balanceGuard;this.verifyGuard=verifyGuard;
  this.storage=storage;this.sql=storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS charge_intents (booking_id TEXT NOT NULL, purpose TEXT NOT NULL, intent TEXT NOT NULL, state TEXT NOT NULL, reference TEXT UNIQUE, PRIMARY KEY(booking_id,purpose))');
 }
 prepare(input){
  const {bookingId,purpose,cardId,customerId,amountCents,bookingReference,consentId,authorized,idempotencyKey}=input;
  if(![bookingId,cardId,customerId,consentId].every(x=>valid(x))||!valid(bookingReference,40)||!valid(idempotencyKey,45)||authorized!==true||!['reservation','balance'].includes(purpose)||!Number.isSafeInteger(amountCents)||amountCents<=0||(purpose==='reservation'&&amountCents!==6000))throw Error('Invalid charge intent');
  const intent={bookingId,purpose,cardId,customerId,amountCents,bookingReference,consentId,authorized,idempotencyKey};
  return this.storage.transactionSync(()=>{
   if(purpose==='reservation')this.reservationGuard(bookingId);else this.balanceGuard(bookingId);
   const existing=this.get(bookingId,purpose);
   if(existing){
    if(JSON.stringify(existing.intent)!==JSON.stringify(intent))throw Error('Existing charge intent must be reconciled');
    return existing;
   }
   this.sql.exec('INSERT INTO charge_intents VALUES (?,?,?,?,NULL)',bookingId,purpose,JSON.stringify(intent),'prepared');
   return this.get(bookingId,purpose);
  });
 }
 get(bookingId,purpose){
  const row=this.sql.exec('SELECT intent,state,reference FROM charge_intents WHERE booking_id=? AND purpose=?',bookingId,purpose).toArray()[0];
  return row?{intent:JSON.parse(row.intent),state:row.state,reference:row.reference}:null;
 }
 markSubmitted(bookingId,purpose){
  return this.storage.transactionSync(()=>{
   const row=this.get(bookingId,purpose);
   if(!row||row.state!=='prepared')throw Error('Intent not available for submission; reconcile first');
   this.sql.exec("UPDATE charge_intents SET state='submitted' WHERE booking_id=? AND purpose=?",bookingId,purpose);
   return row.intent;
  });
 }
 markVerified(bookingId,purpose,payment){
  return this.storage.transactionSync(()=>{
   const row=this.get(bookingId,purpose);
   if(!row||!['submitted','verified'].includes(row.state)||payment?.verified!==true||payment.method!=='square'||payment.amountCents!==row.intent.amountCents||!valid(payment.reference))throw Error('Payment not verified');
   if(row.state==='verified'&&row.reference!==payment.reference)throw Error('Conflicting payment reference');
   if(row.state!=='verified')this.verifyGuard(payment.reference);
   this.sql.exec("UPDATE charge_intents SET state='verified',reference=? WHERE booking_id=? AND purpose=?",payment.reference,bookingId,purpose);
   return this.get(bookingId,purpose);
  });
 }
}
