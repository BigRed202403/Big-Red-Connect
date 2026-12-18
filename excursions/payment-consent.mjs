// Internal SQLite ledger. Caller authenticates the rider and verifies Square card ownership.
// Never accept client assertions of identity, card ownership or consent timestamp.
export const CONSENT_VERSION='2026-12-18.1';
export const CONSENT_TEXT='I authorize Big Red Connect to retain my payment method through Square, charge the $60 reservation payment after approval, and charge the actual remaining excursion fare under the agreed hourly rate, minimum, pickup fee and billing terms. Extensions require approval. No card processing surcharge applies.';
const valid=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const time=x=>Number.isSafeInteger(x)&&x>=0;
export class PaymentConsent{
 constructor(storage){
  this.storage=storage;this.sql=storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS payment_consent (id TEXT PRIMARY KEY, booking_id TEXT NOT NULL, rider_id TEXT NOT NULL, customer_id TEXT NOT NULL, card_id TEXT NOT NULL, version TEXT NOT NULL, terms TEXT NOT NULL, accepted_ms INTEGER NOT NULL, revoked_ms INTEGER)');
 }
 record(input){
  const {id,bookingId,riderId,customerId,cardId,version,acceptedMs,explicitConsent,cardVerified}=input;
  if(![id,bookingId,riderId,customerId,cardId].every(valid)||version!==CONSENT_VERSION||!time(acceptedMs)||explicitConsent!==true||cardVerified!==true)throw Error('Explicit verified consent required');
  return this.storage.transactionSync(()=>{
   const old=this.get(id);
   if(old){
    if(old.booking_id!==bookingId||old.rider_id!==riderId||old.customer_id!==customerId||old.card_id!==cardId||old.version!==version||old.revoked_ms!==null)throw Error('Consent record cannot be reused');
    return old;
   }
   this.sql.exec('INSERT INTO payment_consent VALUES (?,?,?,?,?,?,?,?,NULL)',id,bookingId,riderId,customerId,cardId,version,CONSENT_TEXT,acceptedMs);
   return this.get(id);
  });
 }
 get(id){return this.sql.exec('SELECT * FROM payment_consent WHERE id=?',id).toArray()[0]||null}
 permits({id,bookingId,riderId,customerId,cardId,purpose,nowMs}){
  const row=this.get(id);
  return !!row&&['reservation','balance'].includes(purpose)&&time(nowMs)&&nowMs>=row.accepted_ms&&row.revoked_ms===null&&row.booking_id===bookingId&&row.rider_id===riderId&&row.customer_id===customerId&&row.card_id===cardId;
 }
 revoke({id,riderId,nowMs}){
  return this.storage.transactionSync(()=>{
   const row=this.get(id);
   if(!row||row.rider_id!==riderId||!time(nowMs)||nowMs<row.accepted_ms)throw Error('Consent not available');
   if(row.revoked_ms===null)this.sql.exec('UPDATE payment_consent SET revoked_ms=? WHERE id=?',nowMs,id);
   return this.get(id);
  });
 }
}
