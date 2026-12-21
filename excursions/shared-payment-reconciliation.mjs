import {summarizeVerifiedPayments} from './shared-payment-balance.mjs';
// Internal adapter: inputs must come from authoritative booking/provider records.
// Unapplied or uncertain charges must be resolved before collection.
export function reconcilePaymentHistory({terms,legacyReceipts=[],receipts=[],refunds=[],unresolved=false}){
 if(unresolved)throw Error('Unresolved payment requires review');
 const byRef=new Map();
 for(const r of [...legacyReceipts,...receipts]){
  summarizeVerifiedPayments({...terms,receipts:[r]});
  const key=r.reference;
  const prior=byRef.get(key);
  if(prior&&(prior.method!==r.method||prior.amountCents!==r.amountCents||prior.purpose!==r.purpose))throw Error('Conflicting receipt history');
  byRef.set(key,r);
 }
 const original=[...byRef.values()];
 const gross=summarizeVerifiedPayments({...terms,receipts:original});
 const refunded=new Map(),seen=new Set();
 for(const r of refunds){
  if(!r||r.verified!==true||typeof r.reference!=='string'||!r.reference.trim()||!Number.isSafeInteger(r.amountCents)||r.amountCents<=0)throw Error('Invalid refund');
  const id=r.reference,key=r.paymentReference;
  if(seen.has(id)||byRef.get(key)?.method!==r.method)throw Error('Duplicate or unmatched refund');
  seen.add(id);
  const total=(refunded.get(key)??0)+r.amountCents;
  if(!Number.isSafeInteger(total)||total>byRef.get(key).amountCents)throw Error('Refund exceeds receipt');
  refunded.set(key,total);
 }
 const net=original.map(r=>({...r,amountCents:r.amountCents-(refunded.get(r.reference)??0)})).filter(r=>r.amountCents>0);
 const summary=summarizeVerifiedPayments({...terms,receipts:net});
 return {...summary,grossCollectedCents:gross.totalCollectedCents,refundedCents:gross.totalCollectedCents-summary.totalCollectedCents};
}
