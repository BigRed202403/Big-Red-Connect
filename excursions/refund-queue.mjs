// Explicitly invoked sandbox queue drain. No scheduling or live provider binding.
export async function drainRefundQueue({coordinator,service,limit=25}){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('Invalid queue limit');
 const sql=coordinator.sql;
 const rows=sql.exec("SELECT * FROM refund_queue WHERE state='pending' ORDER BY booking_id LIMIT ?",limit).toArray();
 const summary={completed:0,pending:0,review:0};
 for(const row of rows){
  let state='review';
  try{
   const obligation=coordinator.refundObligation(row.booking_id);
   if(!obligation||obligation.paymentId!==row.payment_id)throw Error('Refund obligation mismatch');
   let result=service.get(row.payment_id);
   if(!result)result=await service.submit(row.booking_id);
   else if(result.state==='PENDING'&&result.refund_ref)result=await service.reconcile(row.payment_id,result.refund_ref);
   if(result?.payment_id!==row.payment_id||result.booking_id!==row.booking_id)throw Error('Refund identity mismatch');
   if(result.state==='COMPLETED'){
    coordinator.completeQueuedRefund(row.booking_id,row.payment_id);
    state='completed';
   }else state=result.state==='PENDING'?'pending':'review';
  }catch{
   // If no request was durably submitted, retry the queue later.
   // An uncertain provider submission requires explicit reconciliation.
   const persisted=service.get(row.payment_id);
   state=!persisted||['COMPLETED','PENDING'].includes(persisted.state)?'pending':'review';
  }
  coordinator.storage.transactionSync(()=>{
   sql.exec("UPDATE refund_queue SET state=? WHERE booking_id=? AND payment_id=? AND state='pending'",state,row.booking_id,row.payment_id);
  });
  summary[state]++;
 }
 return summary;
}
