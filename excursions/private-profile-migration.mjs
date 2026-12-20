import {normalizeRiderPhone} from './verified-phone-login.mjs';
const id=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
export async function profileSnapshotDigest(records){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(records.slice().sort((a,b)=>a.riderId.localeCompare(b.riderId)).map(stable))))),x=>x.toString(16).padStart(2,'0')).join('');
}
const fields=new Set(['riderId','name','phone','homeAddress','gateCode','notes','notifyPref','createdAt','updatedAt']);
export async function readPrivateProfileSnapshot(kv,{maxRecords=1000,bulk=false}={}){
 if(typeof kv?.list!=='function'||typeof kv?.get!=='function'||!Number.isSafeInteger(maxRecords)||maxRecords<1)throw Error('Private profile source required');
 const records=[],seen=new Set(),phones=new Set(),cursors=new Set();let cursor;
 do{
  const page=await kv.list({prefix:'profile:',limit:Math.min(1000,maxRecords),...(cursor?{cursor}:{})});
  if(!Array.isArray(page?.keys)||typeof page.list_complete!=='boolean')throw Error('Incomplete profile snapshot');
  const values=new Map();
  if(bulk){for(let i=0;i<page.keys.length;i+=100){const batch=page.keys.slice(i,i+100).map(k=>k.name);const result=await kv.get(batch);if(!(result instanceof Map))throw Error("Incomplete bulk snapshot");for(const [k,v] of result)values.set(k,v)}}
  for(const key of page.keys){
   if(typeof key?.name!=='string'||!key.name.startsWith('profile:')||seen.has(key.name))throw Error('Invalid source key');
   seen.add(key.name);if(seen.size>maxRecords)throw Error('Profile batch limit');
   const raw=bulk?values.get(key.name):await kv.get(key.name);if(typeof raw!=='string'||raw.length>32768)throw Error('Incomplete profile');
   const p=JSON.parse(raw),phone=normalizeRiderPhone(p?.phone);
   if(!id(p?.riderId)||key.name!=='profile:'+p.riderId||!phone||phones.has(phone)||Object.keys(p).some(k=>!fields.has(k))||Object.values(p).some(v=>typeof v!=='string'&&typeof v!=='boolean'&&v!==null))throw Error('Profile requires owner review');
   phones.add(phone);records.push(p);
  }
  if(page.list_complete)break;
  cursor=page.cursor;if(typeof cursor!=='string'||!cursor||cursors.has(cursor))throw Error('Incomplete profile pagination');cursors.add(cursor);
 }while(cursor);
 return {complete:true,digest:await profileSnapshotDigest(records),records};
}
// Private, idempotent seeds. Never grant a login or attest phone ownership from
// a legacy record. Existing new-store writes cannot be overwritten.
export async function seedVerifiedProfiles({snapshot,expectedDigest,namespace}){
 if(snapshot?.complete!==true||snapshot.digest!==expectedDigest||await profileSnapshotDigest(snapshot.records)!==expectedDigest||typeof namespace?.getByName!=='function')throw Error('Verified profile snapshot required');
 let inserted=0,already=0;
 for(const p of snapshot.records){
  const stub=namespace.getByName(p.riderId),current=await stub.read(p.riderId);
  if(current!==null){if(JSON.stringify(stable(JSON.parse(JSON.stringify(current))))!==JSON.stringify(stable(p)))throw Error('Profile migration collision');already++;continue}
  const result=await stub.seed(p.riderId,p);if(result?.ok!==true)throw Error('Profile seed unconfirmed');const verified=await stub.read(p.riderId);if(verified===null||JSON.stringify(stable(verified))!==JSON.stringify(stable(p)))throw Error('Profile seed readback mismatch');inserted++;
 }
 return {inserted,already,total:inserted+already};
}
