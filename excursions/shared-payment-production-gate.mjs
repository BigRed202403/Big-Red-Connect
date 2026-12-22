import {manualExcursionActorAuthorized,manualExcursionCreationEnabled} from './manual-excursion-gate.mjs';
// Production activation is intentionally separate from already-live legacy payments.
export function sharedLedgerEnabled(env){
 if(env?.EXCURSION_SHARED_LEDGER_ENABLED!=='true')return false;
 if(env.EXCURSION_ENVIRONMENT!=='production')return env.EXCURSION_ENVIRONMENT==='staging'||env.EXCURSION_ENVIRONMENT===undefined;
 return manualExcursionCreationEnabled(env)&&env.EXCURSION_SHARED_LEDGER_READY==='true'&&env.EXCURSION_LIVE_REFUNDS_ENABLED==='true'&&env.EXCURSION_STANDARD_SETTLEMENT_ENABLED==='true'&&env.EXCURSION_STANDARD_SETTLEMENT_READY==='true'&&env.EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED==='true';
}
export function sharedLedgerOwnerAuthorized(env,actor){
 return sharedLedgerEnabled(env)&&actor?.role==='owner'&&typeof actor.id==='string'&&actor.id.trim().length>0&&(env.EXCURSION_ENVIRONMENT!=='production'||manualExcursionActorAuthorized(actor,env));
}

// Disable new approvals and rider links without removing unresolved fences.
export function alternatePaymentDestinations(env){
 try{
  const d=JSON.parse(env.EXCURSION_ALTERNATE_DESTINATIONS);
  const cash=new URL(d.cash_app),venmo=new URL(d.venmo);
  if(Object.keys(d).length!==3||typeof d.enabled!=='boolean'||cash.origin!=='https://cash.app'||venmo.origin!=='https://venmo.com'||cash.username||cash.password||cash.search||cash.hash||venmo.username||venmo.password||venmo.search||venmo.hash||!/^\/\$[A-Za-z0-9_]+$/.test(cash.pathname)||!/^\/u\/[A-Za-z0-9_-]+$/.test(venmo.pathname))return null;
  return {enabled:d.enabled,cash_app:cash.href,venmo:venmo.href};
 }catch{return null}
}
export function alternateApprovalEnabled(env){return sharedLedgerEnabled(env)&&alternatePaymentDestinations(env)?.enabled===true}
