import {readFinancialPage} from './financial-reconciliation.mjs';
import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
export const auditEnabled=env=>env?.EXCURSION_ENVIRONMENT==='staging'&&env.EXCURSION_ADMIN_ENABLED==='true'&&env.EXCURSION_RIDER_ENABLED==='false'&&env.EXCURSION_RECONCILIATION_AUDIT_ENABLED==='true';
// Fixed bounded page per invocation. Only audit metadata is written, never
// booking state, payment records or provider data. No external network calls.
export function runReconciliationAudit({env,ctx,coordinator,now=Date.now()}={}){
 if(!auditEnabled(env)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString()||!Number.isSafeInteger(now)||now<0)throw Error('Unavailable');
 const sql=coordinator.sql;
 return coordinator.storage.transactionSync(()=>{
  sql.exec('CREATE TABLE IF NOT EXISTS reconciliation_audit_checkpoint (id INTEGER PRIMARY KEY CHECK(id=1), cursor TEXT NOT NULL, last_ms INTEGER NOT NULL, summary TEXT NOT NULL)');
  const prior=sql.exec('SELECT cursor,last_ms,summary FROM reconciliation_audit_checkpoint WHERE id=1').toArray()[0];
  if(prior&&now<=prior.last_ms)return JSON.parse(prior.summary);
  const page=readFinancialPage(sql,{after:prior?.cursor??'',limit:25});
  let expiredHolds=0,refundPending=0,unresolvedPayments=0;
  for(const item of page.items){
   if(item.rideStatus==='awaiting_payment'){
    const row=sql.exec('SELECT record FROM booking_state WHERE id=?',item.bookingId).toArray()[0];
    const booking=JSON.parse(row.record);
    if(Number.isSafeInteger(booking.holdExpiresMs)&&booking.holdExpiresMs<=now)expiredHolds++;
   }
   if(item.underlyingStatus==='refund_pending')refundPending++;
   if(item.issues.some(x=>/^square_(reservation|balance)_(prepared|submitted|unapplied)$/.test(x)))unresolvedPayments++;
  }
  const summary={scanned:page.items.length,reviewCount:page.pageTotals.reviewCount,expiredHolds,refundPending,unresolvedPayments,missingFeeCount:page.pageTotals.missingFeeCount,cycleComplete:page.nextCursor===null,checkedAtMs:now};
  sql.exec('INSERT INTO reconciliation_audit_checkpoint VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor,last_ms=excluded.last_ms,summary=excluded.summary',page.nextCursor??'',now,JSON.stringify(summary));
  return summary;
 });
}
export async function dispatchScheduledAudit(env,scheduledTime){
 if(!auditEnabled(env))return {status:'disabled'};
 if(!Number.isSafeInteger(scheduledTime)||scheduledTime<0)throw Error('Invalid schedule');
 const stub=env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY));
 return stub.runReconciliationAudit(scheduledTime);
}

 // Read-only owner checkpoint. No manual execution or schedule mutation.
export function readReconciliationAudit({env,ctx,coordinator,actor}={}){
 if(!auditEnabled(env)||typeof env.EXCURSION_OWNER_EMAIL!=='string'||!env.EXCURSION_OWNER_EMAIL.trim()||actor?.role!=='owner'||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase()||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString())throw Error('Unavailable');
 const sql=coordinator.sql;
 const exists=sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='reconciliation_audit_checkpoint'").toArray()[0];
 const row=exists?sql.exec('SELECT summary FROM reconciliation_audit_checkpoint WHERE id=1').toArray()[0]:null;
 if(!row)return {status:'awaiting_first_run'};
 const s=JSON.parse(row.summary);
 const page=readFinancialPage(sql,{limit:25});
 const p=page.pageTotals;
 // A bounded complete snapshot only. Never label partial page totals as overall totals.
 const totals=page.nextCursor===null?{bookings:page.items.length,recordedReceiptsCents:p.recordedReceiptsCents,recordedRefundsCents:p.recordedRefundsCents,recordedOutstandingCents:p.recordedOutstandingCents,refundDueCents:p.refundDueCents,knownFeeCents:p.knownFeeCents,missingFeeCount:p.missingFeeCount,verifiedSquarePaymentCount:p.verifiedSquarePaymentCount,reviewCount:p.reviewCount,unappliedVerifiedCents:p.unappliedVerifiedCents,netAfterFeesCents:p.missingFeeCount===0&&p.reviewCount===0?p.recordedReceiptsCents-p.recordedRefundsCents-p.knownFeeCents:null}:null;
 return {status:'executed',...Object.fromEntries(['scanned','reviewCount','expiredHolds','refundPending','unresolvedPayments','missingFeeCount','cycleComplete','checkedAtMs'].map(k=>[k,s[k]])),totals};
}
