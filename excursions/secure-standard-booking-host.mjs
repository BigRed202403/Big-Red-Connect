// Production-only standard ride boundary. Its adapter must be private and authoritative:
// request must recompute route/pricing and atomically deduplicate by rider + requestId;
// cancel must atomically recheck ownership and cancellable status before mutation.
// A legacy public bookings HTTP endpoint is NOT a valid adapter.
const path='/secure-rider/bookings';
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const riderId=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>plain(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const str=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const opt=(v,n)=>v===null||typeof v==='string'&&v.length<=n;
const coord=(v,n)=>v===null||typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=n;
const pointKeys=['address','name','placeId','lat','lng'];
const point=(v,pickup=false)=>exact(v,pickup?[...pointKeys,'gate']:pointKeys)&&str(v.address,400)&&opt(v.name,200)&&opt(v.placeId,300)&&coord(v.lat,90)&&coord(v.lng,180)&&(!pickup||typeof v.gate==='string'&&v.gate.length<=250);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const statuses=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const draftKeys=['pickup','dropoff','stops','scheduledFor','passengers','luggageCount','planBy','paymentMethod','estimatedFare'];
const validDraft=v=>exact(v,draftKeys)&&point(v.pickup,true)&&point(v.dropoff)&&Array.isArray(v.stops)&&v.stops.length<=3&&v.stops.every(s=>point(s))&&
 typeof v.scheduledFor==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v.scheduledFor)&&Number.isFinite(Date.parse(v.scheduledFor))&&
 integer(v.passengers,1,4)&&integer(v.luggageCount,0,6)&&['pickup','dropoff'].includes(v.planBy)&&['card','cash'].includes(v.paymentMethod)&&typeof v.estimatedFare==='number'&&Number.isFinite(v.estimatedFare)&&v.estimatedFare>=0;
async function body(req){
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json'||!req.body)throw Error();
 const read=req.body.getReader(),decode=new TextDecoder('utf-8',{fatal:true});let n=0,raw='';
 try{while(true){const {done,value}=await read.read();if(done)break;n+=value.byteLength;if(n>8192){await read.cancel();throw Error()}raw+=decode.decode(value,{stream:true})}raw+=decode.decode()}finally{read.releaseLock()}
 return JSON.parse(raw);
}
const safeStr=(v,n)=>typeof v==='string'?v.slice(0,n):'';
const safeCoord=(v,n)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=n?v:null;
const safePoint=(v,gate=false)=>({address:safeStr(v?.address,400),name:safeStr(v?.name,200),placeId:safeStr(v?.placeId,300),lat:safeCoord(v?.lat,90),lng:safeCoord(v?.lng,180),...(gate?{gate:safeStr(v?.gate,250)}:{})});
const nonnegative=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
export function ownedStandardBookingView(b,owner){
 if(!plain(b)||!id(b.id)||b.rider?.riderId!==owner||!statuses.has(b.status))return null;
 return {id:b.id,status:b.status,type:safeStr(b.type,40),scheduledFor:safeStr(b.scheduledFor,40),
  createdAt:safeStr(b.createdAt,40),updatedAt:safeStr(b.updatedAt,40),
  pickup:safePoint(b.pickup,true),dropoff:safePoint(b.dropoff),stops:Array.isArray(b.stops)?b.stops.slice(0,3).map(p=>safePoint(p)):[],
  rider:{riderId:owner,partySize:integer(b.rider.partySize,1,4)?b.rider.partySize:1},
  pricing:{estimate:nonnegative(b.pricing?.estimate)},metrics:{miles:nonnegative(b.metrics?.miles),minutes:nonnegative(b.metrics?.minutes)},
  metadata:{luggageCount:integer(b.metadata?.luggageCount,0,6)?b.metadata.luggageCount:0}};
}
export function createSecureStandardBookingHost({origin,sessions,adapter,isReady,clock=Date.now}={}){
 if(typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||typeof sessions?.authenticate!=='function'||typeof isReady!=='function'||typeof clock!=='function'||['readOwned','listOwned','requestOwned','cancelOwned'].some(k=>typeof adapter?.[k]!=='function'))throw Error('Trusted booking services required');
 return async(req,env)=>{
  const u=new URL(req.url);
  if(!isReady(env)||u.origin!==origin||u.pathname!==path||req.headers.get('Sec-Fetch-Site')==='cross-site'||(req.headers.has('Origin')&&req.headers.get('Origin')!==origin))return json({error:'not found'},404);
  if(!['GET','POST'].includes(req.method))return json({error:'method not allowed'},405);
  if(req.method==='POST'&&req.headers.get('Origin')!==origin)return json({error:'forbidden'},403);
  const ids=u.searchParams.getAll('id'),bookingId=ids[0];
  if(ids.length>1||[...u.searchParams.keys()].some(k=>k!=='id')||(ids.length&&!id(bookingId)))return json({error:'invalid request'},400);
  let actor;try{actor=await sessions.authenticate(req)}catch{return json({error:'unauthorized'},401)}
  if(actor?.role!=='rider'||!riderId(actor.id))return json({error:'unauthorized'},401);
  const owner=actor.id;
  if(req.method==='GET'){
   try{
    if(bookingId){const view=ownedStandardBookingView(await adapter.readOwned(owner,bookingId),owner);return view?.id===bookingId?json(view):json({error:'not found'},404);}
    const rows=await adapter.listOwned(owner);
    if(!Array.isArray(rows)||rows.length>200)throw Error();
    return json(rows.map(b=>ownedStandardBookingView(b,owner)).filter(Boolean));
   }catch{return json({error:'booking service unavailable'},503)}
  }
  let b;try{b=await body(req);
   if(bookingId){if(!exact(b,['action'])||b.action!=='cancel')throw Error();}
   else if(!exact(b,['requestId','draft'])||!id(b.requestId)||!validDraft(b.draft)||Date.parse(b.draft.scheduledFor)<=clock())throw Error();
  }catch{return json({error:'invalid request'},400)}
  try{
   if(bookingId){
    const result=await adapter.cancelOwned(owner,bookingId);
    if(result?.status==='not_found')return json({error:'not found'},404);
    if(result?.status==='conflict')return json({error:'cannot cancel'},409);
    if(result?.status!=='cancelled')throw Error();
    return json({ok:true});
   }
   const result=await adapter.requestOwned(owner,b.requestId,b.draft);
   if(result?.status==='quote_changed'&&integer(result.estimateCents,0,Number.MAX_SAFE_INTEGER))return json({error:'quote changed',estimateCents:result.estimateCents},409);
   if(result?.status==='conflict')return json({error:'request changed or unavailable'},409);
   if(result?.status!=='requested'||!id(result.id))throw Error();
   return json({id:result.id},201);
  }catch{return json({error:'booking service unavailable'},503)}
 };
}
