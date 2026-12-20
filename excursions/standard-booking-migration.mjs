// Private cutover planner. No live record data is logged, returned to the
// browser or committed to source control. This runs only after real operational
// fencing/drain evidence; a boolean feature flag alone is insufficient.
import {planStandardDispatchCutover} from './standard-dispatch-cutover.mjs';
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const validOwner=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,'0')).join('');
const validHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const fenced=e=>e?.legacyIngressBlocked===true&&e?.directIngressBlocked===true&&e?.allLegacyWritersStopped===true&&e?.outstandingWritesDrained===true&&e?.sourceSnapshotVerified===true&&validHash(e.sourceDigest);
const states=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const active=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP']);
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
export async function standardSnapshotDigest(records){
 if(!Array.isArray(records)||records.some(b=>!validId(b?.id)))throw Error('Invalid snapshot');
 return hash(JSON.stringify(records.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(stable)));
}
export async function readPrivateStandardBookingSnapshot(kv,{maxRecords=5000,bulk=false}={}){
 if(typeof kv?.list!=='function'||typeof kv?.get!=='function'||!Number.isSafeInteger(maxRecords)||maxRecords<1)throw Error('Private snapshot source required');
 const records=[],seen=new Set(),cursors=new Set();let cursor;
 do{
  const page=await kv.list({prefix:'booking:',limit:Math.min(1000,maxRecords),...(cursor?{cursor}:{})});
  if(!Array.isArray(page?.keys)||typeof page.list_complete!=='boolean')throw Error('Incomplete snapshot');
  const values=new Map();
  if(bulk){for(let i=0;i<page.keys.length;i+=100){const batch=page.keys.slice(i,i+100).map(k=>k.name);const result=await kv.get(batch);if(!(result instanceof Map))throw Error("Incomplete bulk snapshot");for(const [k,v] of result)values.set(k,v)}}
  for(const key of page.keys){
   if(typeof key?.name!=='string'||!key.name.startsWith('booking:')||seen.has(key.name))throw Error('Invalid snapshot key');
   seen.add(key.name);if(seen.size>maxRecords)throw Error('Snapshot exceeds reviewed batch limit');
   const raw=bulk?values.get(key.name):await kv.get(key.name);if(typeof raw!=='string'||raw.length>32768)throw Error('Incomplete snapshot record');
   const b=JSON.parse(raw);
   if(!validId(b?.id)||key.name!=='booking:'+b.id||!states.has(String(b.status).toUpperCase()))throw Error('Invalid snapshot record');
   records.push(b);
  }
  if(page.list_complete){cursor=undefined;break;}
  cursor=page.cursor;if(typeof cursor!=='string'||!cursor||cursors.has(cursor))throw Error('Incomplete snapshot pagination');cursors.add(cursor);
 }while(cursor);
 return {complete:true,digest:await standardSnapshotDigest(records),records};
}
export async function prepareStandardBookingMigration({readEvidence,readSnapshot,resolveReviewedOwner,resolveWindow,now=Date.now()}={}){
 if([readEvidence,readSnapshot,resolveReviewedOwner,resolveWindow].some(f=>typeof f!=='function')||!Number.isSafeInteger(now))throw Error('Trusted cutover services required');
 const notReady=reason=>({ready:false,reason});
 try{
  const evidence=await readEvidence();if(!fenced(evidence))return notReady('legacy writer drain and verified source digest required');
  const snap=await readSnapshot();
  if(snap?.complete!==true||!Array.isArray(snap.records)||snap.records.length>5000||snap.digest!==evidence.sourceDigest||await standardSnapshotDigest(snap.records)!==snap.digest)return notReady('snapshot not verified');
  const dispatch=await planStandardDispatchCutover({snapshot:snap.records,complete:true,mutationsFenced:true,resolveWindow,now});
  if(!dispatch.ready)return notReady(dispatch.reason);
  const plan=await buildLegacyPlan(snap,dispatch.commands,resolveReviewedOwner);
  const final=await readEvidence();
  if(!fenced(final)||final.sourceDigest!==snap.digest)return notReady('cutover evidence changed');
  return plan;
 }catch{return notReady('snapshot preparation unavailable')}
}

// Pure transformation shared by the unfenced, read-only rehearsal and the
// actual fenced migration. Rehearsal cannot return a committable plan.
async function buildLegacyPlan(snap,commands,resolveReviewedOwner){
 const records=[];let unassignedClosed=0;
 for(const b of snap.records){
  const status=String(b.status).toUpperCase();
  const decision=await resolveReviewedOwner(b);
  const owner=decision?.attested===true&&validOwner(decision.riderId)?decision.riderId:null;
  if(!owner&&active.has(status))return {ready:false,reason:'active booking ownership needs owner review'};
  if(!owner)unassignedClosed++;
  const record={...b,status,rider:{...(b.rider||{}),riderId:owner}};
  const digest=await hash(JSON.stringify(stable(record)));
  records.push({id:b.id,owner,digest,record});
 }
 const planDigest=await hash(JSON.stringify(stable({records:records.map(r=>({id:r.id,owner:r.owner,digest:r.digest})).sort((a,b)=>a.id.localeCompare(b.id)),commands:commands.slice().sort((a,b)=>a.id.localeCompare(b.id))})));
 return {ready:true,sourceDigest:snap.digest,planDigest,records,commands,counts:{records:records.length,accepted:commands.length,unassignedClosed}};
}
export async function previewClosedLegacyPlan(snap,validate){
 try{
  if(snap?.complete!==true||!Array.isArray(snap.records)||snap.records.length>5000||!validHash(snap.digest)||await standardSnapshotDigest(snap.records)!==snap.digest||snap.records.some(b=>!['COMPLETED','CANCELLED','DECLINED'].includes(String(b.status).toUpperCase())))return {status:'review_required'};
  const plan=await buildLegacyPlan(snap,[],async()=>null);
  if(!plan.ready||typeof validate!=='function')return {status:'review_required'};
  validate(plan);
  return {status:'rehearsed',records:plan.counts.records,driverOnlyHistory:plan.counts.unassignedClosed,planDigest:plan.planDigest};
 }catch{return {status:'review_required'}}
}
