// Pure validation for session-owned profile editing. Persistence is deliberately
// separate until all legacy writers are fenced and concurrent updates serialized.
const limits={name:120,homeAddress:500,gateCode:200,notes:2000};
export function validateOwnedProfilePatch(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid profile update');
 const keys=Object.keys(input);
 if(!keys.length||keys.some(k=>!Object.hasOwn(limits,k)&&k!=='notifyPref'))throw Error('Invalid profile fields');
 const patch={};
 for(const key of keys){
  const value=input[key];
  if(typeof value!=='string')throw Error('Invalid profile value');
  if(key==='notifyPref'){
   if(!['both','sms','push'].includes(value))throw Error('Invalid notification preference');
   patch[key]=value;
  }else{
   const trimmed=value.trim();
   if(trimmed.length>limits[key]||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed))throw Error('Invalid profile value');
   patch[key]=trimmed;
  }
 }
 return patch;
}
