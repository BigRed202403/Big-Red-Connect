import {createGeneralRiderRequestHost,dispatchGeneralRiderRequest} from './general-rider-request-host.mjs';
import {createOwnedExcursionHost} from './operational-app-host.mjs';
import {createRiderEnrollment} from './rider-enrollment.mjs';
import {createIdentityProofs} from './rider-identity-proof.mjs';
import {createRiderSessions} from './rider-session.mjs';
import {createRiderSessionHost} from './rider-session-host.mjs';
import {createSecureRiderHost} from './secure-rider-host.mjs';

const unavailable=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const enabled=env=>env?.EXCURSION_ENVIRONMENT==='staging'&&env?.EXCURSION_RIDER_ENABLED==='true';
const proofStore=stub=>({
 create:(...args)=>stub.create(...args),
 async consume(...args){
  const record=await stub.consume(...args);
  return record===null?null:{riderId:await record.riderId,expiresAt:await record.expiresAt};
 }
});
const sessionStore=stub=>({
 create:(...args)=>stub.create(...args),
 delete:(...args)=>stub.delete(...args),
 async get(...args){
  const record=await stub.get(...args);
  return record===null?null:{riderId:await record.riderId,issuedAt:await record.issuedAt,expiresAt:await record.expiresAt};
 }
});

// Composition only. Never mount on production or connect production bindings.
// authenticateOwner must be a verified server-side identity adapter, not a header.
export function createStagingRiderAuth({env,origin,authenticateOwner,now=Date.now,fixtureOnly=false,resolvePricing}={}){
 if(!enabled(env))return {
  fetch:async()=>unavailable(),
  async issueEnrollment(){throw Error('Enrollment disabled')}
 };
 if(typeof authenticateOwner!=='function'||typeof env.RIDER_PROOFS?.getByName!=='function'||typeof env.RIDER_SESSIONS?.getByName!=='function'||typeof env.RESERVATION_LOCK?.getByName!=='function')throw Error('Private staging bindings required');

 const namespace=fixtureOnly?'owner-fixture':'staging';
 // The two credential types cannot redeem each other's tokens.
 const enrollment=createRiderEnrollment({origin,now,authenticateOwner,store:proofStore(env.RIDER_PROOFS.getByName(namespace+'-enrollment-v1'))});
 const proofs=createIdentityProofs({now,resolveVerifiedIdentity:enrollment.resolveVerifiedIdentity,store:proofStore(env.RIDER_PROOFS.getByName(namespace+'-identity-proof-v1'))});
 const sessions=createRiderSessions({origin,now,ttlMs:fixtureOnly?900000:43200000,store:sessionStore(env.RIDER_SESSIONS.getByName(namespace+'-rider-session-v1')),
  async consumeVerifiedProof(enrollmentToken){
   // Exchange the one-time enrollment credential on the server. The
   // intermediate proof is never returned to or accepted from the browser.
   return proofs.consume(await proofs.issue(enrollmentToken));
  }
 });
 const login=createRiderSessionHost({origin,sessions});
 const payment=createSecureRiderHost({origin,sessions});
 const general=typeof resolvePricing==='function'&&!fixtureOnly?createGeneralRiderRequestHost({origin,sessions,resolvePricing,dispatch:dispatchGeneralRiderRequest}):null;
 const trips=createOwnedExcursionHost({origin,sessions,requestAvailable:general!==null});
 return {
  async authenticateFixture(request){return fixtureOnly&&enabled(env)?sessions.authenticate(request):null},
  // Private call for a verified operator adapter. No public issuance handler.
  async issueEnrollment(request,attestation){
   if(!enabled(env)||new URL(request.url).pathname!=='/secure-admin/rider-enrollment'||new URL(request.url).search)throw Error('Enrollment disabled');
   return enrollment.issue(request,attestation);
  },
  async fetch(request){
   if(!enabled(env))return unavailable();
   const url=new URL(request.url);
   if(url.origin!==origin)return unavailable();
   if(['/secure-rider/session','/secure-rider/logout'].includes(url.pathname))return login(request,env);
   if(url.pathname==='/secure-rider/payment')return payment(request,env);
   if(url.pathname==='/secure-rider/excursions')return trips(request,env);
   if(general&&['/secure-rider/excursions/quote','/secure-rider/excursions/request'].includes(url.pathname))return general(request,env);
   return unavailable();
  }
 };
}
