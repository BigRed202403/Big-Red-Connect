import {previewVerifiedReceipt,summarizeVerifiedPayments} from './shared-payment-balance.mjs';
import {reconcilePaymentHistory} from './shared-payment-reconciliation.mjs';
const rowsOf=cursor=>typeof cursor.toArray==='function'?cursor.toArray():[...cursor];
// Internal only. Caller must authenticate, verify tender and resolve authoritative
// fare terms. Not wired to production until legacy references and refunds reconcile.
export class SharedPaymentStore {
 constructor(storage,{legacyGuard=()=>{}}={}){
  this.storage=storage;this.sql=storage.sql;this.legacyGuard=legacyGuard;
  this.sql.exec('CREATE TABLE IF NOT EXISTS shared_payment_receipts (reference TEXT PRIMARY KEY, booking_id TEXT NOT NULL, command_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL)');
  this.sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_payment_raw_reference ON shared_payment_receipts(json_extract(payload,'$.receipt.reference'))");
  this.sql.exec('CREATE TABLE IF NOT EXISTS shared_payment_revisions (booking_id TEXT PRIMARY KEY, revision INTEGER NOT NULL)');
 }
 read(bookingId){
  const revision=rowsOf(this.sql.exec('SELECT revision FROM shared_payment_revisions WHERE booking_id=?',bookingId))[0]?.revision??0;
  const receipts=rowsOf(this.sql.exec('SELECT payload FROM shared_payment_receipts WHERE booking_id=? ORDER BY rowid',bookingId)).map(r=>JSON.parse(r.payload).receipt);
  return {revision,receipts};
 }
 record(command){return this.storage.transactionSync(()=>this.recordInTransaction(command))}
 // Private: caller must already hold the authoritative coordinator transaction.
 // Legacy context is derived in that transaction, never from an HTTP request.
 recordInTransaction({bookingId,commandId,expectedRevision,terms,receipt,actorId,nowMs},history=null){
  const valid=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=200;
  if(![bookingId,commandId,actorId].every(valid)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(nowMs)||nowMs<0||!receipt||!valid(receipt.reference)||receipt.verified!==true)throw Error('Invalid receipt command');
  const normalized={method:receipt.method,reference:receipt.reference,purpose:receipt.purpose,amountCents:receipt.amountCents,verified:true};
  const payload=JSON.stringify({bookingId,commandId,expectedRevision,terms:{fareCents:terms.fareCents,reservationRequiredCents:terms.reservationRequiredCents??0},receipt:normalized,actorId});
   const prior=rowsOf(this.sql.exec('SELECT payload FROM shared_payment_receipts WHERE command_id=?',commandId))[0];
   const state=this.read(bookingId);
   if(prior){if(JSON.parse(prior.payload).command!==payload)throw Error('Command conflict');return {revision:state.revision,summary:history?reconcilePaymentHistory({terms,...history,receipts:state.receipts}):summarizeVerifiedPayments({...terms,receipts:state.receipts}),replayed:true}}
   if(state.revision!==expectedRevision)throw Error('Revision conflict');
   const reference=JSON.stringify([normalized.method,normalized.reference]);
   if(rowsOf(this.sql.exec("SELECT reference FROM shared_payment_receipts WHERE json_extract(payload,'$.receipt.reference')=?",normalized.reference)).length)throw Error('Receipt already recorded');
   this.legacyGuard(normalized.reference);
   let summary;
   if(history){
    const before=reconcilePaymentHistory({terms,...history,receipts:state.receipts});
    if(normalized.purpose!=='tip'&&normalized.amountCents>before.balanceCents)throw Error('Receipt exceeds outstanding fare');
    if(normalized.purpose==='reservation'&&normalized.amountCents>before.reservationOutstandingCents)throw Error('Receipt exceeds reservation requirement');
    summary=reconcilePaymentHistory({terms,...history,receipts:[...state.receipts,normalized]});
   }else summary=previewVerifiedReceipt({...terms,receipts:state.receipts},normalized);
   const revision=state.revision+1;if(!Number.isSafeInteger(revision))throw Error('Revision overflow');
   this.sql.exec('INSERT INTO shared_payment_receipts(reference,booking_id,command_id,payload) VALUES(?,?,?,?)',reference,bookingId,commandId,JSON.stringify({command:payload,receipt:normalized,actorId,nowMs}));
   this.sql.exec('INSERT INTO shared_payment_revisions(booking_id,revision) VALUES(?,?) ON CONFLICT(booking_id) DO UPDATE SET revision=excluded.revision',bookingId,revision);
   return {revision,summary,replayed:false};
 }
}
