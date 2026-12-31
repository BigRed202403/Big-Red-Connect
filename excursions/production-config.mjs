// Internal Worker configuration adapter. All actual values stay in Cloudflare bindings.
export const CONFIG_GROUPS=Object.freeze(Object.fromEntries(Object.entries({
  "BRC_READINESS_CONFIG": [
    "EXCURSION_LIVE_PAYMENTS_READY",
    "EXCURSION_MANUAL_OWNER_READY",
    "EXCURSION_NOTIFICATIONS_READY",
    "EXCURSION_OWNER_REVIEW_READY",
    "EXCURSION_REVIEWED_IDENTITY_READY",
    "EXCURSION_RIDER_PAGES_READY",
    "EXCURSION_SHARED_DISPATCH_READY",
    "EXCURSION_SHARED_LEDGER_READY",
    "EXCURSION_STANDARD_BOOKINGS_READY",
    "EXCURSION_STANDARD_DRIVER_READY",
    "EXCURSION_STANDARD_FALLBACK_READY",
    "EXCURSION_STANDARD_MANUAL_READY",
    "EXCURSION_STANDARD_SETTLEMENT_READY",
    "EXCURSION_TRANSACTIONAL_PROFILE_READY"
  ],
  "BRC_MIGRATION_CONFIG": [
    "EXCURSION_MIGRATION_BOOKING_DIGEST",
    "EXCURSION_MIGRATION_DRAINED_MS",
    "EXCURSION_MIGRATION_ENABLED",
    "EXCURSION_MIGRATION_EXECUTE_ENABLED",
    "EXCURSION_MIGRATION_FENCE_REFERENCE",
    "EXCURSION_MIGRATION_PROFILE_DIGEST",
    "EXCURSION_STANDARD_MIGRATION_ENABLED"
  ],
  "BRC_DIAGNOSTIC_CONFIG": [
    "EXCURSION_MAPS_SMOKE_ENABLED",
    "EXCURSION_QUO_PREFLIGHT_ENABLED"
  ]
}).map(([name,keys])=>[name,Object.freeze(keys)])));
const names=Object.keys(CONFIG_GROUPS);
const invalid=()=>new Error('Worker configuration unavailable');
export function normalizeProductionEnv(env){
 if(!env||typeof env!=='object')throw invalid();
 const present=names.filter(name=>name in env);
 if(!present.length)return env; // Existing deployment and isolated test harnesses.
 if(present.length!==names.length)throw invalid();
 const values=Object.create(null);
 for(const name of names){
  const keys=CONFIG_GROUPS[name];
  if(keys.some(key=>key in env))throw invalid(); // No ambiguous mixed configuration.
  const raw=env[name];
  if(typeof raw!=='string'||new TextEncoder().encode(raw).length>5120)throw invalid();
  let parsed;try{parsed=JSON.parse(raw)}catch{throw invalid()}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length!==keys.length)throw invalid();
  for(const key of keys){
   if(!Object.hasOwn(parsed,key)||typeof parsed[key]!=='string')throw invalid();
   if((key.endsWith('_READY')||key.endsWith('_ENABLED'))&&!['true','false'].includes(parsed[key]))throw invalid();
   values[key]=parsed[key];
  }
 }
 // Keep original native binding objects and any other runtime properties intact.
 // No grouped value can override a credential, resource binding or independent switch.
 return Object.assign(Object.create(env),values);
}
