import {createStagingOwnerAuthenticator} from './staging-owner-auth.mjs';
import {createStagingRiderAuth} from './staging-rider-auth.mjs';
import {DEMO_BOOKING_ID} from './staging-owner-booking-demo.mjs';
import {fixtureFarePreview} from './staging-rider-preview.mjs';
import {submitFixtureRequest} from './staging-rider-request.mjs';
import {riderFixturePage} from './staging-rider-fixture-page.mjs';
export const riderFixturePath='/secure-admin/rider-fixture';
export const riderFixtureEnabled=env=>env?.EXCURSION_ENVIRONMENT==='staging'&&env.EXCURSION_ADMIN_ENABLED==='true'&&env.EXCURSION_RIDER_ENABLED==='false'&&env.EXCURSION_RIDER_FIXTURE_ENABLED==='true';
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const riderId='brc-owner-sandbox-rider-v1';
// All routes remain behind the existing owner Access boundary. No caller
// identity or booking selection, no public enrollment, no payment mutation.
export async function handleRiderFixture(request,env,ctx,isEmptyPost){
 const u=new URL(request.url),origin=env?.EXCURSION_STAGING_ORIGIN;
 const routes={request:'/secure-rider/request',preview:'/secure-rider/preview',enroll:'/secure-admin/rider-enrollment',session:'/secure-rider/session',logout:'/secure-rider/logout',payment:'/secure-rider/payment'};
 const isPage=u.pathname===riderFixturePath;
 const action=u.pathname.slice(riderFixturePath.length+1);
 if(!riderFixtureEnabled(env)||!origin||!origin.startsWith('https://')||u.origin!==origin||(!isPage&&(u.search||!Object.hasOwn(routes,action)||u.pathname!==riderFixturePath+'/'+action)))return json({error:'not found'},404);
 const authenticateOwner=createStagingOwnerAuthenticator({ctx,env});
 const owner=await authenticateOwner(request);
 if(owner?.role!=='owner')return json({error:'forbidden'},403);
 if(isPage)return request.method==='GET'?riderFixturePage():json({error:'method not allowed'},405);
 if(request.method!==(action==='payment'?'GET':'POST'))return json({error:'method not allowed'},405);
 if(action!=='payment'&&request.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
 if(['enroll','logout'].includes(action)&&!await isEmptyPost(request))return json({error:'unexpected body'},400);
 try{
  // Explicit private composition only. The Worker public gate stays false.
  const scopedEnv={EXCURSION_ENVIRONMENT:'staging',EXCURSION_RIDER_ENABLED:'true',RIDER_PROOFS:env.RIDER_PROOFS,RIDER_SESSIONS:env.RIDER_SESSIONS,RESERVATION_LOCK:env.RESERVATION_LOCK};
  const auth=createStagingRiderAuth({env:scopedEnv,origin,authenticateOwner,fixtureOnly:true});
  if(action==='request')return submitFixtureRequest(request,await auth.authenticateFixture(request),env);
  if(action==='preview')return fixtureFarePreview(request,await auth.authenticateFixture(request),riderId);
  const target=new URL(routes[action],origin);
  if(action==='payment')target.searchParams.set('id',DEMO_BOOKING_ID);
  const headers=new Headers();
  for(const k of ['Origin','Cookie','Content-Type'])if(request.headers.has(k))headers.set(k,request.headers.get(k));
  const internal=new Request(target,{method:request.method,headers,...(action==='session'?{body:request.body,duplex:'half'}:{})});
  if(action==='enroll')return json({proof:await auth.issueEnrollment(internal,{riderId,contactVerified:true})},200);
  return await auth.fetch(internal);
 }catch{return json({error:'unavailable'},503)}
}
