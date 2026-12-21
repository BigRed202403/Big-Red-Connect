// Internal guard for use inside the coordinator's atomic transaction.
// Existing references must be reconciled, never collected again.
export function assertUnusedLegacyPaymentReference(sql,reference){
 if(typeof reference!=='string'||!reference.length||reference.trim()!==reference||reference.length>200)throw Error('Invalid payment reference');
 const queries=[
 'SELECT booking_id FROM payment_references WHERE reference=?',
 'SELECT booking_id FROM reservation_payment_dispositions WHERE reference=?',
 'SELECT booking_id FROM standard_payment_settlements WHERE reference=?',
 'SELECT booking_id FROM excursion_balance_settlements WHERE reference=?',
 'SELECT booking_id FROM charge_intents WHERE reference=?',
 'SELECT booking_id FROM hosted_checkout_intents WHERE payment_id=?',
 'SELECT booking_id FROM hosted_balance_intents WHERE payment_id=?'
 ];
 for(const query of queries)if([...sql.exec(query,reference)].length)throw Error('Existing payment reference requires reconciliation');
}
