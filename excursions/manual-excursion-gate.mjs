// The manual-owner release has its own two-key gate in addition to the existing
// reviewed production booking, identity, dispatch and payment capabilities.
const productionGates=['EXCURSION_ADMIN_ENABLED','EXCURSION_SHARED_DISPATCH_READY','EXCURSION_STANDARD_BOOKINGS_READY','EXCURSION_LEGACY_BOOKINGS_FENCED','EXCURSION_TRANSACTIONAL_PROFILE_READY','EXCURSION_LEGACY_PROFILE_FENCED','EXCURSION_GENERAL_REQUEST_ENABLED','EXCURSION_OWNER_REVIEW_READY','EXCURSION_OPERATIONAL_TIMING_ENABLED','EXCURSION_LIVE_PAYMENT_ENABLED','EXCURSION_LIVE_PAYMENTS_READY','EXCURSION_STANDARD_MANUAL_READY','EXCURSION_MANUAL_OWNER_ENABLED','EXCURSION_MANUAL_OWNER_READY'];
export function manualExcursionCreationEnabled(env){
 if(env?.EXCURSION_ENVIRONMENT==='staging')return env.EXCURSION_MANUAL_OWNER_ENABLED==='true';
 return env?.EXCURSION_ENVIRONMENT==='production'&&productionGates.every(k=>env[k]==='true')&&typeof env.EXCURSION_OWNER_EMAIL==='string'&&/^[^\s@]+@[^\s@]+$/.test(env.EXCURSION_OWNER_EMAIL);
}
export function manualExcursionActorAuthorized(actor,env){
 return manualExcursionCreationEnabled(env)&&actor?.role==='owner'&&typeof actor.id==='string'&&actor.id.trim()===actor.id&&actor.id.length>0&&actor.id.length<=200&&(env.EXCURSION_ENVIRONMENT!=='production'||actor.id===env.EXCURSION_OWNER_EMAIL.toLowerCase());
}
