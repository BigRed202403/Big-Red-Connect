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
export function alternateApprovalEnabled(env){return sharedLedgerEnabled(env)&&env.EXCURSION_ALTERNATE_APPROVAL_ENABLED==='true'}
