import {createSecureProfileClient} from './secure-profile-client.mjs';
import {connectAuthenticatedRiderGuard} from './secure-session-guard.mjs';
// Explicit secure-page entry point. Legacy pages must not call until cutover.
export async function bootstrapSecureRider({request=globalThis.fetch,target=window}={}){
 const client=createSecureProfileClient({request});
 const profile=await client.load();
 const session=await connectAuthenticatedRiderGuard({request,target,expectedRiderId:profile.riderId});
 if(!session)throw Error('Authenticated rider session unavailable');
 return {profile,client,session};
}
