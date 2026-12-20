import {createLiveSquareHostedCheckout} from './square-hosted-checkout.mjs';
import {createHostedCheckoutRecovery,createHostedCheckoutWorkflow} from './hosted-checkout-intents.mjs';
// Owner runs bounded maintenance after cancelling or expiring a hold. Existing
// provider payment is always reconciled before closing; no new checkout creation.
export async function runLiveCheckoutMaintenance({env,coordinator,actor,now=Date.now,squareFactory=createLiveSquareHostedCheckout}={}){
 if(env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_LIVE_PAYMENT_ENABLED!=='true'||actor?.role!=='owner'||actor.id!==env.EXCURSION_OWNER_EMAIL?.toLowerCase())throw Error('Owner maintenance required');
 const at=now(),rows=coordinator.sql.exec("SELECT h.booking_id FROM hosted_checkout_intents h JOIN booking_state b ON b.id=h.booking_id LEFT JOIN hosted_checkout_closures c ON c.booking_id=h.booking_id WHERE NOT EXISTS (SELECT 1 FROM reservation_payment_dispositions d WHERE d.booking_id=h.booking_id) AND h.state IN ('created','submitted','verified') AND (c.state IS NULL OR c.state IN ('closing','review')) AND (json_extract(b.record,'$.status') IN ('cancelled','expired') OR (json_extract(b.record,'$.status')='awaiting_payment' AND json_extract(b.record,'$.holdExpiresMs')<=?)) ORDER BY h.booking_id LIMIT 10",at).toArray();
 const summary={closed:0,refundPending:0,review:0},ledger=coordinator.hostedCheckout,square=squareFactory({env,purpose:'reservation'});
 const recovery=createHostedCheckoutRecovery({ledger,square,assertClosureEligible:id=>coordinator.assertHostedClosureEligible(id,now()),finalize:(id,ref)=>coordinator.finalizeHostedReservation({bookingId:id,paymentReference:ref},now())});
 const workflow=createHostedCheckoutWorkflow({ledger,square,beginEligible:()=>{throw Error('No creation from maintenance')}});
 for(const {booking_id:id} of rows){
  try{
   coordinator.assertHostedClosureEligible(id,now());
   let row=ledger.get(id);
   if(row.state==='submitted'){await workflow.recover(id);row=ledger.get(id)}
   const result=row.state==='verified'||row.closeState?await recovery.reconcile(id):await recovery.close(id);
   if(result.status==='cancelled_no_tender')summary.closed++;
   else if(result.status==='paid'&&result.disposition.refundPending)summary.refundPending++;
   else summary.review++;
  }catch{summary.review++}
 }
 return summary;
}
