import {summarizeVerifiedPayments} from './shared-payment-balance.mjs';
// Internal adapter: inputs must come from authoritative booking/provider records.
// Unapplied or uncertain charges must be resolved before collection.
export function reconcilePaymentHistory({terms,legacyReceipts=[],receipts=[],refunds=[],unresolved=false}){
 if(unresolved)throw Error('Unresolved payment requires review');
 const byRef=new Map();
 for(const r of [...legacyReceipts,...receipts]){
  summarizeVerifiedPayments({...terms,receipts:[r]});
  const key=JSON.stringify([r.method,r.reference]);
  const prior=byRef.get(key);
  if(prior&&(prior.amountCents!==r.amountCents||prior.purpose!==r.purpose))throw Error('Conflicting receipt history');
  byRef.set(key,r);
 }
 const original=[...byRef.values()];
 const gross=summarizeVerifiedPayments({...terms,receipts:original});
 const refunded=new Map(),seen=new Set();
 for(const r of refunds){
  if(!r||r.verified!==true||typeof r.reference!=='string'||!r.reference.trim()||!Number.isSafeInteger(r.amountCents)||r.amountCents<=0)throw Error('Invalid refund');
  const id=JSON.stringify([r.method,r.reference]),key=JSON.stringify([r.method,r.paymentReference]);
  if(seen.has(id)||!byRef.has(key))throw Error('Duplicate or unmatched refund');
  seen.add(id);
  const total=(refunded.get(key)??0)+r.amountCents;
  if(!Number.isSafeInteger(total)||total>byRef.get(key).amountCents)throw Error('Refund exceeds receipt');
  refunded.set(key,total);
 }
 const net=original.map(r=>({...r,amountCents:r.amountCents-(refunded.get(JSON.stringify([r.method,r.reference]))??0)})).filter(r=>r.amountCents>0);
 const summary=summarizeVerifiedPayments({...terms,receipts:net});
 return {...summary,grossCollectedCents:gross.totalCollectedCents,refundedCents:gross.totalCollectedCents-summary.totalCollectedCents};
}
