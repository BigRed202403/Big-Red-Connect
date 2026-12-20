// Private namespace adapter. Never expose the namespace or seed method to riders.
export function createProductionProfileStorage(namespace){
 if(typeof namespace?.getByName!=='function')throw Error('Profile storage unavailable');
 const stub=id=>{
  if(typeof id!=='string'||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(id))throw Error('Invalid identity');
  return namespace.getByName(id);
 };
 return Object.freeze({
  async get(key){
   if(typeof key!=='string'||!key.startsWith('profile:'))throw Error('Invalid profile key');
   const id=key.slice(8),p=await stub(id).read(id);
   if(p===null)return null;
   // RPC results may be proxies; explicitly serialize before crossing boundaries.
   return JSON.stringify(p);
  },
  async update(id,patch){await stub(id).update(id,patch);return {ok:true};}
 });
}
