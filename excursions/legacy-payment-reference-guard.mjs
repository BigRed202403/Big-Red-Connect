function assertVenueReference(sql,reference){
 if(rowsOf(sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='venue_invoice_payment_refs'")).length&&rowsOf(sql.exec('SELECT invoice_id FROM venue_invoice_payment_refs WHERE reference=?',reference)).length)throw Error('Existing venue invoice reference requires reconciliation');
}
const rowsOf=cursor=>typeof cursor.toArray==='function'?cursor.toArray():[...cursor];
// Internal guard for use inside the coordinator's atomic transaction.
// Existing references must be reconciled, never collected again.
export function assertUnusedLegacyPaymentReference(sql,reference){
 if(typeof reference!=='string'||!reference.length||reference.trim()!==reference||reference.length>200)throw Error('Invalid payment reference');
 assertVenueReference(sql,reference);
 const queries=[
 'SELECT booking_id FROM payment_references WHERE reference=?',
 'SELECT booking_id FROM reservation_payment_dispositions WHERE reference=?',
 'SELECT booking_id FROM standard_payment_settlements WHERE reference=?',
 'SELECT booking_id FROM excursion_balance_settlements WHERE reference=?',
 'SELECT booking_id FROM charge_intents WHERE reference=?',
 'SELECT booking_id FROM hosted_checkout_intents WHERE payment_id=?',
 'SELECT booking_id FROM hosted_balance_intents WHERE payment_id=?',
 'SELECT booking_id FROM shared_square_checkouts WHERE reference=?',
 'SELECT booking_id FROM shared_payment_refunds WHERE reference=?'
 ];
 for(const query of queries)if(rowsOf(sql.exec(query,reference)).length)throw Error('Existing payment reference requires reconciliation');
}

// The only exception is a specific already-verified provider intent being
// consumed by its own booking/purpose. All settlement/disposition rows are
// still conflicts; callers handle exact idempotent replay before this check.
export function assertCollectiblePaymentReference(sql,reference,provider=null){
 assertVenueReference(sql,reference);
 if(!provider){assertUnusedLegacyPaymentReference(sql,reference)}
 else{
  if(typeof reference!=='string'||!reference.length||reference.trim()!==reference||reference.length>200)throw Error('Invalid payment reference');
  if(!['charge_intents','hosted_checkout_intents','hosted_balance_intents'].includes(provider.table)||!['reservation','balance'].includes(provider.purpose))throw Error('Invalid provider context');
  const tables=['payment_references','reservation_payment_dispositions','standard_payment_settlements','excursion_balance_settlements','charge_intents','hosted_checkout_intents','hosted_balance_intents'];
  let matched=false;
  for(const table of tables){
   const column=table.startsWith('hosted_')?'payment_id':'reference';
   const rows=rowsOf(sql.exec('SELECT * FROM '+table+' WHERE '+column+'=?',reference));
   for(const row of rows){
    const purpose=table==='charge_intents'?row.purpose:table==='hosted_checkout_intents'?'reservation':table==='hosted_balance_intents'?'balance':null;
    if(table!==provider.table||row.booking_id!==provider.bookingId||purpose!==provider.purpose||row.state!=='verified'||matched)throw Error('Existing payment reference requires reconciliation');
    matched=true;
   }
  }
  if(!matched)throw Error('Verified payment intent missing');
 }
 // Shared ledger keys historically encode the tender method. Compare the raw
 // reference independently of that method to prevent cross-channel reuse.
 for(const table of ['shared_square_checkouts','shared_payment_refunds'])if(rowsOf(sql.exec('SELECT booking_id FROM '+table+' WHERE reference=?',reference)).length)throw Error('Existing shared financial reference requires reconciliation');
 if(rowsOf(sql.exec("SELECT booking_id FROM shared_payment_receipts WHERE json_extract(payload,'$.receipt.reference')=?",reference)).length)throw Error('Existing shared payment reference requires reconciliation');
}
