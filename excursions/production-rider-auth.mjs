// Production-only composition. Mount in one dedicated private SQLite DO, with
// an authoritative canonical-profile reader (never a public phone index).
// No public identity-review route or synthetic fallback; no outbound SMS.
import {InboundRiderChallenges,createInboundRiderVerification} from './inbound-rider-verification.mjs';
import {PhoneVerificationRateLimiter} from './phone-verification-rate-limiter.mjs';
import {ReviewedRiderIdentityRegistry,createReviewedRiderIdentityService,createReviewedRiderSessionGuard} from './reviewed-rider-identity.mjs';
import {RiderSessionStore} from './rider-session-store.mjs';
import {createRiderSessions} from './rider-session.mjs';
import {createInboundRiderHost} from './inbound-rider-host.mjs';
import {createOwnedRiderIdentityHost} from './canonical-rider-profile.mjs';
import {createProductionProfileHost} from './production-profile-host.mjs';
import {createSecureStandardBookingHost} from './secure-standard-booking-host.mjs';
import {createQuoInboundWebhook} from './quo-inbound-webhook.mjs';

export const PRODUCTION_RIDER_AUTH_OBJECT='production-rider-auth-v1';
export const PRODUCTION_LOGIN_PATH='/secure-rider/login';
export const PRODUCTION_QUO_PATH='/webhooks/quo/inbound-verification';
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store'}});
export function productionRiderAuthReady(env){
 return env?.EXCURSION_ENVIRONMENT==='production'&&env.EXCURSION_PRODUCTION_RIDER_AUTH_ENABLED==='true'&&env.EXCURSION_REVIEWED_IDENTITY_READY==='true'&&env.EXCURSION_QUO_INBOUND_ENABLED==='true'&&env.EXCURSION_LEGACY_PROFILE_FENCED==='true';
}
// The isolated preflight authenticates only a provider delivery. No storage,
 // identity, session, payment or outbound-message dependency is reachable.
export async function productionQuoPreflight(request,env,now=Date.now){
 if(new URL(request.url).pathname!==PRODUCTION_QUO_PATH||env?.EXCURSION_ENVIRONMENT!=='production'||env.EXCURSION_QUO_PREFLIGHT_ENABLED!=='true'||productionRiderAuthReady(env))return null;
 const webhook=await createQuoInboundWebhook({environment:'production',productionReady:true,enabled:true,origin:env.EXCURSION_RIDER_ORIGIN,secret:env.QUO_WEBHOOK_SECRET,orgId:env.QUO_ORG_ID,inboxId:env.QUO_INBOX_ID,businessPhone:env.QUO_BUSINESS_PHONE,acceptVerifiedMessage:async()=>{},now});
 return webhook(request);
}
export async function createProductionRiderAuth({ctx,env,phoneKeySecret,loadExistingProfile,profileStore,standardBookingAdapter,authenticateOwner,resolveClientKey,now=Date.now}={}){
 if(!productionRiderAuthReady(env)||!ctx?.storage?.sql||typeof loadExistingProfile!=='function'||typeof authenticateOwner!=='function'||typeof resolveClientKey!=='function')throw Error('Production rider authorization unavailable');
 const origin=env.EXCURSION_RIDER_ORIGIN;
 const options={environment:'production',productionReady:true,origin};
 const identities=await createReviewedRiderIdentityService({...options,origin:env.EXCURSION_IDENTITY_ADMIN_ORIGIN,registry:new ReviewedRiderIdentityRegistry(ctx),loadExistingProfile,authenticateOwner,phoneKeySecret});
 const verifier=await createInboundRiderVerification({...options,enabled:true,store:new InboundRiderChallenges(ctx),limiter:new PhoneVerificationRateLimiter(ctx),resolveExistingRider:identities.resolveExistingRider,phoneKeySecret,businessPhone:env.QUO_BUSINESS_PHONE,now});
 const ttlMs=30*24*60*60*1000;
 const store=new RiderSessionStore(ctx,{maxTtlMs:ttlMs});
 const sessions=createRiderSessions({origin,store,consumeVerifiedProof:verifier.consumeVerifiedProof,now,ttlMs,rolling:true});
 const guarded=createReviewedRiderSessionGuard({sessions,identities});
 const host=createInboundRiderHost({...options,enabled:true,login:verifier,sessions:{issue:sessions.issue,revoke:sessions.revoke,authenticate:guarded.authenticate,renew:sessions.renew},resolveClientKey,continueToHub:env.EXCURSION_TRANSACTIONAL_PROFILE_READY==='true'&&env.EXCURSION_STANDARD_BOOKINGS_READY==='true'&&env.EXCURSION_SHARED_DISPATCH_READY==='true'&&env.EXCURSION_LEGACY_BOOKINGS_FENCED==='true'&&env.EXCURSION_STANDARD_DRIVER_READY==='true'&&env.EXCURSION_STANDARD_MANUAL_READY==='true'&&env.EXCURSION_STANDARD_FALLBACK_READY==='true'&&env.EXCURSION_STANDARD_SETTLEMENT_ENABLED==='true'&&env.EXCURSION_STANDARD_SETTLEMENT_READY==='true'&&env.EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED==='true'&&env.EXCURSION_LIVE_PAYMENT_ENABLED==='true'&&env.EXCURSION_LIVE_PAYMENTS_READY==='true'&&env.EXCURSION_RIDER_PAGES_READY==='true'});
 const identityHost=createOwnedRiderIdentityHost({origin,sessions:guarded});
 const profileHost=profileStore?createProductionProfileHost({origin,sessions:guarded,profileStore,isReady:e=>productionRiderAuthReady(e)&&e.EXCURSION_TRANSACTIONAL_PROFILE_READY==='true'}):null;
 const standardBookingHost=standardBookingAdapter?createSecureStandardBookingHost({origin,sessions:guarded,adapter:standardBookingAdapter,isReady:e=>productionRiderAuthReady(e)&&e.EXCURSION_TRANSACTIONAL_PROFILE_READY==='true'&&e.EXCURSION_STANDARD_BOOKINGS_READY==='true'&&e.EXCURSION_SHARED_DISPATCH_READY==='true'&&e.EXCURSION_LEGACY_BOOKINGS_FENCED==='true'&&e.EXCURSION_STANDARD_DRIVER_READY==='true'&&e.EXCURSION_STANDARD_MANUAL_READY==='true'&&e.EXCURSION_STANDARD_FALLBACK_READY==='true'&&e.EXCURSION_STANDARD_SETTLEMENT_ENABLED==='true'&&e.EXCURSION_STANDARD_SETTLEMENT_READY==='true'&&e.EXCURSION_STANDARD_HOSTED_PAYMENT_ENABLED==='true'&&e.EXCURSION_LIVE_PAYMENT_ENABLED==='true'&&e.EXCURSION_LIVE_PAYMENTS_READY==='true'}):null;
 const webhook=await createQuoInboundWebhook({...options,enabled:true,secret:env.QUO_WEBHOOK_SECRET,orgId:env.QUO_ORG_ID,inboxId:env.QUO_INBOX_ID,businessPhone:env.QUO_BUSINESS_PHONE,acceptVerifiedMessage:verifier.acceptVerifiedMessage,now});
 return Object.freeze({
  // Call only from private server composition. Owner verification happens again
  // within the reviewed identity service; no rider-supplied ID can issue a session.
  async resolveReviewedPhone(phone){const actor=await authenticateOwner();if(actor?.role!=='owner'||!actor.id)throw Error('Owner authorization required');return identities.resolveExistingRider(phone)},
  async approveExisting(request,input){if(!productionRiderAuthReady(env))throw Error('Unavailable');return identities.approveExisting(request,input)},
  async authenticate(request){return productionRiderAuthReady(env)&&new URL(request.url).origin===origin?guarded.authenticate(request):null},
  async fetch(request){
   if(!productionRiderAuthReady(env))return hidden();
   const u=new URL(request.url);
   if(u.origin!==origin)return hidden();
   if(u.pathname==='/secure-rider/bookings')return standardBookingHost?standardBookingHost(request,env):hidden();
   if(u.pathname==='/secure-rider/profile')return profileHost?profileHost(request,env):hidden();
   if(u.pathname==='/secure-rider/identity')return identityHost(request,env);
   if(u.pathname===PRODUCTION_QUO_PATH)return webhook(request);
   if(u.pathname===PRODUCTION_LOGIN_PATH||u.pathname.startsWith(PRODUCTION_LOGIN_PATH+'/'))return host(request);
   return hidden();
  }
 });
}

