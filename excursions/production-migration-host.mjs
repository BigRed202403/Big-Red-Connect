import {checkProductionConnections,mapsSmokeEnabled} from './production-connection-check.mjs';
import {migrationPreviewPage} from './production-migration-preview.mjs';
import {readPrivateProfileSnapshot,seedVerifiedProfiles} from './private-profile-migration.mjs';
import {readPrivateStandardBookingSnapshot,prepareStandardBookingMigration,previewClosedLegacyPlan} from './standard-booking-migration.mjs';
import {validateLegacySnapshotPlan} from './standard-rider-booking-store.mjs';
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const owner=(a,e)=>a?.role==='owner'&&typeof e.EXCURSION_OWNER_EMAIL==='string'&&a.id===e.EXCURSION_OWNER_EMAIL.toLowerCase();
const closed=new Set(['COMPLETED','CANCELLED','DECLINED']);
export const migrationEnabled=e=>e?.EXCURSION_ENVIRONMENT==='production'&&e.EXCURSION_MIGRATION_ENABLED==='true'&&e.EXCURSION_STANDARD_MIGRATION_ENABLED==='true'&&e.EXCURSION_STANDARD_BOOKINGS_READY!=='true'&&e.EXCURSION_TRANSACTIONAL_PROFILE_READY!=='true'&&e.EXCURSION_RIDER_PAGES_READY!=='true';
function evidence(env,now){
 const t=Number(env.EXCURSION_MIGRATION_DRAINED_MS);
 // Operator must independently verify actual deployed fence, writer inventory
 // and drain before recording the evidence in runtime config. This code checks
 // freshness, exact source digests and closed-booking state, not just a flag.
 if(env.EXCURSION_LEGACY_BOOKINGS_FENCED!=='true'||env.EXCURSION_LEGACY_PROFILE_FENCED!=='true'||!Number.isSafeInteger(t)||t<1||now-t<120000||now-t>86400000||!digest(env.EXCURSION_MIGRATION_BOOKING_DIGEST)||!digest(env.EXCURSION_MIGRATION_PROFILE_DIGEST)||!env.EXCURSION_MIGRATION_FENCE_REFERENCE)throw Error('Verified fence and drain required');
 return {legacyIngressBlocked:true,directIngressBlocked:true,allLegacyWritersStopped:true,outstandingWritesDrained:true,sourceSnapshotVerified:true,sourceDigest:env.EXCURSION_MIGRATION_BOOKING_DIGEST};
}
function transferEnabled(env,now=Date.now()){
 if(!migrationEnabled(env)||env.EXCURSION_MIGRATION_EXECUTE_ENABLED!=='true'||env.EXCURSION_LIVE_PAYMENT_ENABLED==='true'||env.EXCURSION_NOTIFICATIONS_ENABLED==='true')return false;
 try{evidence(env,now);return true}catch{return false}
}
export async function runProductionMigration({env,actor,action,expected,now=Date.now,readProfiles=()=>readPrivateProfileSnapshot(env.LEGACY_PROFILE_SOURCE,{bulk:true}),readBookings=()=>readPrivateStandardBookingSnapshot(env.LEGACY_BOOKINGS_SOURCE,{bulk:true}),commitBookings,applyIdentityReviews}={}){
 if(!migrationEnabled(env)||!owner(actor,env)||!['preview','rehearse','execute'].includes(action)||(action==='execute'&&env.EXCURSION_MIGRATION_EXECUTE_ENABLED!=='true'))return {status:'unavailable'};
 try{
  const profiles=await readProfiles(),bookings=await readBookings();
  if(!profiles.complete||!bookings.complete||!digest(profiles.digest)||!digest(bookings.digest))throw Error();
  const active=bookings.records.filter(b=>!closed.has(String(b.status).toUpperCase())).length;
  const summary={profiles:profiles.records.length,bookings:bookings.records.length,active,profileDigest:profiles.digest,bookingDigest:bookings.digest};
  if(action==='preview')return {status:'preview',...summary};
  if(action==='rehearse'){const plan=await previewClosedLegacyPlan(bookings,validateLegacySnapshotPlan);if(plan.status!=='rehearsed')return {status:'review_required'};return {...plan,...summary};}
  evidence(env,now());
  if(active||expected?.profileDigest!==profiles.digest||expected?.bookingDigest!==bookings.digest||profiles.digest!==env.EXCURSION_MIGRATION_PROFILE_DIGEST||bookings.digest!==env.EXCURSION_MIGRATION_BOOKING_DIGEST) return {status:'review_required'};
  // Historical records remain owner-only until separately reviewed. Do not
  // automatically resolve ownership from the legacy phone or rider ID.
  const plan=await prepareStandardBookingMigration({readEvidence:async()=>evidence(env,now()),readSnapshot:readBookings,resolveReviewedOwner:async()=>null,resolveWindow:async()=>{throw Error('Active booking must finish')},now:now()});
  if(!plan.ready||plan.sourceDigest!==bookings.digest)return {status:'review_required'};
  const check=await readProfiles();if(check.digest!==profiles.digest)return {status:'review_required'};
  const seeds=await seedVerifiedProfiles({snapshot:profiles,expectedDigest:profiles.digest,namespace:env.RIDER_PROFILE_PRIVATE});
  // Recheck source after idempotent seeds and before atomic booking import.
  if((await readProfiles()).digest!==profiles.digest||(await readBookings()).digest!==bookings.digest)return {status:'review_required'};
  evidence(env,now());
  const imported=await commitBookings(actor,plan);
  if(!['imported','already-imported'].includes(imported?.status)||imported.records!==summary.bookings||imported.accepted!==0)throw Error();
  const result={status:'migrated',profiles:seeds.total,bookings:imported.records,driverOnlyHistory:plan.counts.unassignedClosed};
  if(typeof applyIdentityReviews==='function'){
   const reviews=await applyIdentityReviews(actor,profiles.digest);
   if(reviews?.status!=='identity_applied'||![reviews.approved,reviews.pending].every(v=>Number.isSafeInteger(v)&&v>=0)||reviews.approved+reviews.pending!==seeds.total)throw Error('Identity review promotion unverified');
   result.reviewedIdentities=reviews.approved;result.pendingIdentities=reviews.pending;
  }
  return result;
 }catch{return {status:'review_required'}}
}
export function createProductionMigrationHost({origin,authenticate,execute,checkConnections=checkProductionConnections,runMapsSmoke,identityReview}){
 const json=(v,status)=>Response.json(v,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
 return async(req,env)=>{
  // An authenticated, read-only top-level navigation may originate in another app.
  // Keep all POST requests on the canonical same-origin endpoint.
  const u=new URL(req.url),page=req.method==='GET';if(!migrationEnabled(env)||u.origin!==origin||!(u.pathname==='/secure-admin/migration'||(page&&u.pathname==='/secure-admin/migration/'))||(!page&&(u.search||req.headers.get('Sec-Fetch-Site')==='cross-site')))return json({error:'not found'},404);
  if(!['GET','POST'].includes(req.method))return json({error:'method not allowed'},405);
  if(req.method==='POST'&&req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  const actor=await authenticate(req,env);if(!owner(actor,env))return json({error:'unauthorized'},401);
  if(req.method==='GET')return migrationPreviewPage({transferEnabled:transferEnabled(env),mapsSmokeEnabled:mapsSmokeEnabled(env),identityReviewEnabled:typeof identityReview==='function'&&env.EXCURSION_MIGRATION_EXECUTE_ENABLED!=='true'});
  let b;try{
   if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
   const reader=req.body.getReader(),d=new TextDecoder('utf-8',{fatal:true});let n=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>1024){await reader.cancel();throw Error()}s+=d.decode(value,{stream:true})}s+=d.decode()}finally{reader.releaseLock()}
   b=JSON.parse(s);
   if(b?.action==='identity_attest'){
    if(Object.keys(b).length!==5||typeof b.riderId!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(b.riderId)||!digest(b.profileDigest)||typeof b.verifiedContactPhone!=='string'||b.verifiedContactPhone.length>40||b.contactVerified!==true)throw Error();
   }else if(['preview','rehearse','connections','maps_smoke','identity_list'].includes(b?.action)?Object.keys(b).length!==1:b?.action!=='execute'||Object.keys(b).length!==3||!digest(b.profileDigest)||!digest(b.bookingDigest))throw Error();
  }catch{return json({error:'invalid request'},400)}
  if(['identity_list','identity_attest'].includes(b.action)){
   if(typeof identityReview!=='function'||env.EXCURSION_MIGRATION_EXECUTE_ENABLED==='true')return json({error:'not found'},404);
   try{const result=await identityReview(actor,b);return json(result,result.status==='unavailable'?404:result.status==='review_required'?409:200)}catch{return json({status:'review_required'},409)}
  }
  if(b.action==='maps_smoke'){if(!mapsSmokeEnabled(env)||typeof runMapsSmoke!=='function')return json({error:'not found'},404);return json(await runMapsSmoke(actor),200);}
  if(b.action==='connections'){const result=await checkConnections(env);return json(result,result.status==='unavailable'?404:200);}
  if(b.action==='execute'&&!transferEnabled(env))return json({error:'not found'},404);
  const result=await execute(actor,b);return json(result,result.status==='unavailable'?404:result.status==='review_required'?409:200);
 };
}
