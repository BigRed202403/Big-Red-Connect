// Shared checkout uses the isolated provider environment. Existing Square-hosted order/payment
// validation is reused; no saved cards, raw card data or payment creation here.
import {safeHostedCheckoutLink} from './square-hosted-checkout.mjs';
const id=(x,max=200)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
const rows=(sql,q,...args)=>sql.exec(q,...args).toArray();
export class SharedSquareCheckout {
 constructor(sql,environment='sandbox'){
  if(!['sandbox','production'].includes(environment))throw Error('Invalid checkout environment');
  this.environment=environment;
  this.sql=sql;
  sql.exec('CREATE TABLE IF NOT EXISTS shared_square_checkouts (attempt_id TEXT PRIMARY KEY,booking_id TEXT NOT NULL,purpose TEXT NOT NULL,intent TEXT NOT NULL,state TEXT NOT NULL,checkout TEXT,reference TEXT UNIQUE,result TEXT)');
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_square_active ON shared_square_checkouts(booking_id) WHERE state IN ('prepared','submitted','created','late')");
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_square_active_v2 ON shared_square_checkouts(booking_id) WHERE state IN ('prepared','submitted','created','closing','late')");
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_square_order ON shared_square_checkouts(json_extract(checkout,'$.orderId'))");
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_square_link ON shared_square_checkouts(json_extract(checkout,'$.linkId'))");
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_square_key ON shared_square_checkouts(json_extract(intent,'$.idempotencyKey'))");
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS shared_square_booking_ref ON shared_square_checkouts(json_extract(intent,'$.bookingReference'))");
 }
 get(attemptId){const row=rows(this.sql,'SELECT * FROM shared_square_checkouts WHERE attempt_id=?',attemptId)[0];return row?{...row,intent:JSON.parse(row.intent),checkout:row.checkout?JSON.parse(row.checkout):null,result:row.result?JSON.parse(row.result):null}:null}
 prepare({attemptId,bookingId,purpose,amountCents,bookingReference,idempotencyKey}){
  if(!id(attemptId)||!id(bookingId)||!id(bookingReference,40)||!id(idempotencyKey,45)||!['reservation','balance'].includes(purpose)||!Number.isSafeInteger(amountCents)||amountCents<=0)throw Error('Invalid shared checkout');
  const intent={bookingId,purpose,amountCents,bookingReference,idempotencyKey,authorized:true};
  const previous=this.get(attemptId);
  if(previous){if(JSON.stringify(previous.intent)!==JSON.stringify(intent))throw Error('Checkout command conflict');return previous}
  // A unique Square order identifier cannot overlap legacy order references.
  for(const table of ['hosted_checkout_intents','hosted_balance_intents'])if(rows(this.sql,'SELECT booking_id FROM '+table+' WHERE booking_reference=? OR idempotency_key=?',bookingReference,idempotencyKey).length)throw Error('Legacy checkout identity conflict');
  this.sql.exec("INSERT INTO shared_square_checkouts VALUES (?,?,?,?,'prepared',NULL,NULL,NULL)",attemptId,bookingId,purpose,JSON.stringify(intent));
  return this.get(attemptId);
 }
 submit(attemptId){const row=this.get(attemptId);if(row?.state!=='prepared')throw Error('Checkout requires reconciliation');this.sql.exec("UPDATE shared_square_checkouts SET state='submitted' WHERE attempt_id=?",attemptId);return row.intent}
 created(attemptId,checkout){
  const row=this.get(attemptId),{linkId,orderId,locationId,url}=checkout??{};
  if(!id(linkId)||!id(orderId,192)||!id(locationId)||!safeHostedCheckoutLink(url,this.environment))throw Error('Invalid checkout identity');
  const normalized={linkId,orderId,locationId,url};
  if(row?.state==='created'&&JSON.stringify(row.checkout)===JSON.stringify(normalized))return row;
  if(row?.state!=='submitted')throw Error('Checkout requires reconciliation');
  for(const table of ['hosted_checkout_intents','hosted_balance_intents'])if(rows(this.sql,'SELECT booking_id FROM '+table+' WHERE order_id=? OR link_id=?',orderId,linkId).length)throw Error('Legacy checkout identity conflict');
  this.sql.exec("UPDATE shared_square_checkouts SET state='created',checkout=? WHERE attempt_id=?",JSON.stringify(normalized),attemptId);return this.get(attemptId);
 }
 // Only a never-submitted claim can be released without provider evidence.
 abandonPrepared(attemptId){
  const r=this.get(attemptId);if(r?.state!=='prepared')throw Error('Checkout requires reconciliation');
  this.sql.exec("UPDATE shared_square_checkouts SET state='closed' WHERE attempt_id=?",attemptId);
  return {status:'closed'};
 }
 beginClosing(attemptId){
  const r=this.get(attemptId);if(r?.state!=='created')throw Error('Checkout requires reconciliation');
  this.sql.exec("UPDATE shared_square_checkouts SET state='closing' WHERE attempt_id=?",attemptId);return r;
 }
 closeVerified(attemptId){
  const r=this.get(attemptId);if(r?.state==='closed')return {status:'closed'};
  if(!['created','closing'].includes(r?.state))throw Error('Checkout requires reconciliation');
  this.sql.exec("UPDATE shared_square_checkouts SET state='closed' WHERE attempt_id=?",attemptId);return {status:'closed'};
 }
 validatePayment(attemptId,p){
  const r=this.get(attemptId);
  if(!r||!['created','closing','applied','late','refunded_late'].includes(r.state)||p?.verified!==true||p.method!=='square'||!id(p.reference)||p.amountCents!==r.intent.amountCents||p.orderId!==r.checkout.orderId||p.linkId!==r.checkout.linkId||p.locationId!==r.checkout.locationId)throw Error('Verified shared checkout receipt required');
  if(r.reference&&r.reference!==p.reference)throw Error('Conflicting checkout receipt');
  return r;
 }
}
