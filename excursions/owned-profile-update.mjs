// Atomic mutation contract: implementation must serialize all writes for a rider.
// Do not implement mutateProfile as an unprotected KV get/put pair.
import {validateOwnedProfilePatch} from './owned-profile-patch.mjs';
import {normalizeRiderPhone} from './verified-phone-login.mjs';
export function createOwnedProfileUpdater({mutateProfile}={}){
 if(typeof mutateProfile!=='function')throw Error('Atomic profile mutation required');
 return async(actor,input)=>{
  if(actor?.role!=='rider'||typeof actor.id!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(actor.id))throw Error('Unauthorized');
  const patch=validateOwnedProfilePatch(input);
  const id=actor.id;
  await mutateProfile(id,current=>{
   if(!current||current.riderId!==id||!normalizeRiderPhone(current.phone))throw Error('Profile unavailable');
   return {...current,...patch};
  });
  return {ok:true};
 };
}
