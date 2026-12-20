// Private owner-authorized migration. Never mount as a public rider endpoint.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
export function createProductionProfileMigration({namespace,loadExistingProfile,authenticateOwner,legacyWritesFenced}={}){
 if(typeof namespace?.getByName!=='function'||typeof loadExistingProfile!=='function'||typeof authenticateOwner!=='function'||typeof legacyWritesFenced!=='function')throw Error('Migration unavailable');
 return async function migrate(request,id){
  const actor=await authenticateOwner(request);
  if(actor?.role!=='owner'||!await legacyWritesFenced())throw Error('Migration unavailable');
  if(typeof id!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(id))throw Error('Invalid identity');
  const profile=await loadExistingProfile(id);
  if(profile?.riderId!==id||!normalizeRiderPhone(profile.phone))throw Error('Invalid canonical profile');
  const stub=namespace.getByName(id);
  const existing=await stub.read(id);
  if(existing!==null)return {status:'already-initialized'};
  await stub.seed(id,profile);
  return {status:'initialized'};
 };
}
