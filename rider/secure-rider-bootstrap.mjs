import {createSecureProfileClient} from './secure-profile-client.mjs';
import {connectAuthenticatedRiderGuard} from './secure-session-guard.mjs';
// Explicit secure-page entry point. Legacy pages must not call until cutover.
export async function bootstrapSecureRider({request=globalThis.fetch,target=window}={}){
 const client=createSecureProfileClient({request});
 let profile;
 try{profile=await client.load()}catch(error){
  // Only an explicit unauthenticated response navigates; outages and malformed
  // profiles retain the existing error state and never fall back to legacy data.
  if(error?.status===401)target.location?.replace('/secure-rider/login');
  throw error;
 }
 const session=await connectAuthenticatedRiderGuard({request,target,expectedRiderId:profile.riderId});
 if(!session)throw Error('Authenticated rider session unavailable');
 return {profile,client,session};
}
