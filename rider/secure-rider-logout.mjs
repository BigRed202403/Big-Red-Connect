// Explicit logout only; never clear rider state on a transient network failure.
export function createSecureRiderLogout({session,clearLocalState,logoutOneSignal,navigate}={}){
 if([session?.logout,session?.dispose,clearLocalState,logoutOneSignal,navigate].some(fn=>typeof fn!=='function'))throw Error('Logout unavailable');
 let pending=null;
 return function logout(){
  if(pending)return pending;
  pending=(async()=>{
   if(!await session.logout())return false;
   session.dispose();
   try{await logoutOneSignal()}catch{/* Push cleanup must not prevent local logout. */}
   await clearLocalState();
   await navigate();
   return true;
  })().finally(()=>{pending=null});
  return pending;
 };
}
