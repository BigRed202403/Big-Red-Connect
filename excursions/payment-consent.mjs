// Internal SQLite ledger. Caller authenticates the rider and verifies Square card ownership.
// Never accept client assertions of identity, card ownership or consent timestamp.
export const CONSENT_VERSION='2026-12-18.1';
export const CONSENT_TEXT='I authorize Big Red Connect to retain my payment method through Square, charge the $60 reservation payment after approval, and charge the actual remaining excursion fare under the agreed hourly rate, minimum, pickup fee and billing terms. Extensions require approval. No card processing surcharge applies.';
export const STANDARD_CONSENT_VERSION='2026-12-18.standard.1';
export function standardConsentText(amountCents){
 if(!Number.isSafeInteger(amountCents)||amountCents<=0)throw Error('Invalid authorized fare');
 return 'I authorize Big Red Connect to charge my selected Square payment method =>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const time=x=>Number.isSafeInteger(x)&&x>=0;
export class PaymentConsent{
 constructor(storage){
  this.storage=storage;this.sql=storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS payment_consent (id TEXT PRIMARY KEY, booking_id TEXT NOT NULL, rider_id TEXT NOT NULL, customer_id TEXT NOT NULL, card_id TEXT NOT NULL, version TEXT NOT NULL, terms TEXT NOT NULL, accepted_ms INTEGER NOT NULL, revoked_ms INTEGER)');
 }
 record(input){
  const {id,bookingId,riderId,customerId,cardId,version,acceptedMs,explicitConsent,cardVerified,amountCents}=input;
  const terms=version===STANDARD_CONSENT_VERSION?standardConsentText(amountCents):CONSENT_TEXT;
  if(![id,bookingId,riderId,customerId,cardId].every(valid)||![CONSENT_VERSION,STANDARD_CONSENT_VERSION].includes(version)||!time(acceptedMs)||explicitConsent!==true||cardVerified!==true)throw Error('Explicit verified consent required');
  return this.storage.transactionSync(()=>{
   const old=this.get(id);
   if(old){
    if(old.booking_id!==bookingId||old.rider_id!==riderId||old.customer_id!==customerId||old.card_id!==cardId||old.version!==version||old.terms!==terms||old.revoked_ms!==null)throw Error('Consent record cannot be reused');
    return old;
   }
   this.sql.exec('INSERT INTO payment_consent VALUES (?,?,?,?,?,?,?,?,NULL)',id,bookingId,riderId,customerId,cardId,version,terms,acceptedMs);
   return this.get(id);
  });
 }
 get(id){return this.sql.exec('SELECT * FROM payment_consent WHERE id=?',id).toArray()[0]||null}
 permits({id,bookingId,riderId,customerId,cardId,purpose,nowMs,rideKind='excursion',amountCents}){
  const row=this.get(id);
  if(!row)return false;
  if(rideKind==='standard'){
   if(row.version!==STANDARD_CONSENT_VERSION||purpose!=='balance'||!Number.isSafeInteger(amountCents)||amountCents<=0||row.terms!==standardConsentText(amountCents))return false;
  }else if(rideKind!=='excursion'||row.version!==CONSENT_VERSION)return false;
  return ['reservation','balance'].includes(purpose)&&time(nowMs)&&nowMs>=row.accepted_ms&&row.revoked_ms===null&&row.booking_id===bookingId&&row.rider_id===riderId&&row.customer_id===customerId&&row.card_id===cardId;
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
+(amountCents/100).toFixed(2)+' after completion of this specific ride. No reservation deposit or card processing surcharge applies. Any fare change requires new authorization.';
}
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
