import {DRIVER_LOCK_KEY} from './bookings-adapter.mjs';
import {POLICY} from './domain.mjs';
export const REQUEST_FIXTURE_ID='brc-rider-request-fixture-v1';
const RIDER='brc-owner-sandbox-rider-v1';
const enabled=e=>e?.EXCURSION_ENVIRONMENT==='staging'&&e.EXCURSION_ADMIN_ENABLED==='true'&&e.EXCURSION_RIDER_ENABLED==='false'&&e.EXCURSION_RIDER_FIXTURE_ENABLED==='true';
const authorized=a=>a?.role==='rider'&&a.id===RIDER;
const valid=d=>d&&Object.keys(d).length===4&&d.acknowledged===true&&d.policyVersion===POLICY.version&&Number.isSafeInteger(d.durationMinutes)&&d.durationMinutes>=60&&d.durationMinutes<=480&&d.durationMinutes%15===0&&Number.isSafeInteger(d.passengers)&&d.passengers>=1&&d.passengers<=4;
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export async function submitFixtureRequest(request,actor,env){
 if(!enabled(env)||!authorized(actor))return json({error:'unauthorized'},401);
 if(request.headers.get('Origin')!==env.EXCURSION_STAGING_ORIGIN)return json({error:'forbidden'},403);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return json({error:'JSON required'},415);
 const reader=request.body?.getReader();if(!reader)return json({error:'invalid input'},400);
 let d;
 try{const decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>512){await reader.cancel();return json({error:'invalid input'},400)}raw+=decoder.decode(value,{stream:true})}d=JSON.parse(raw+decoder.decode());if(!valid(d))return json({error:'invalid input'},400)}catch{return json({error:'invalid input'},400)}finally{reader.releaseLock()}
 try{const r=await env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).submitFixtureRequest(d,actor);return json({status:await r.status,bookingStatus:await r.bookingStatus,durationMinutes:await r.durationMinutes,passengers:await r.passengers,paymentCreated:false},(await r.status)==='conflict'?409:200)}catch{return json({error:'unavailable'},503)}
}
// One durable synthetic booking only. No caller-selected identity, itinerary,
// pickup timestamp, pricing, or payment fields. Existing fixtures untouched.
export function runFixtureRequest({env,ctx,coordinator,draft,actor,now=Date.now()}){
 if(!enabled(env)||!authorized(actor)||!valid(draft)||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString()||!Number.isSafeInteger(now))throw Error('Unavailable');
 const id=REQUEST_FIXTURE_ID,read=()=>coordinator.readOwnedContext(id,actor)?.booking;
 const view=(status,b)=>({status,bookingStatus:b.status,durationMinutes:b.durationMinutes,passengers:b.passengers});
 const prior=read();if(prior)return view(prior.durationMinutes===draft.durationMinutes&&prior.passengers===draft.passengers?'existing':'conflict',prior);
 const r=coordinator.executeForRider({id,commandId:id+'-request',action:'request',expectedRevision:0,input:{pickupMs:now+86400000,durationMinutes:draft.durationMinutes,passengers:draft.passengers,itinerary:{type:'private',pickup:'Synthetic pickup',dropoff:'Synthetic dropoff',description:'Authenticated Sandbox request'}}},actor,now);
 if(!r.ok)throw Error('Unavailable');const booking=read();if(!booking)throw Error('Unavailable');return view('requested',booking);
}

export function readFixtureRequest({env,ctx,coordinator,actor}){
 if(!enabled(env)||actor?.role!=='owner'||!env.EXCURSION_OWNER_EMAIL||actor.id!==env.EXCURSION_OWNER_EMAIL.toLowerCase()||ctx.id.toString()!==env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY).toString())throw Error('Unavailable');
 const b=coordinator.readOwnedContext(REQUEST_FIXTURE_ID,{role:'rider',id:RIDER})?.booking;
 if(!b)return {status:'not_submitted'};
 return {status:'recorded',bookingStatus:b.status,durationMinutes:b.durationMinutes,passengers:b.passengers,pickupMs:b.pickupMs,paidCents:b.paidCents};
}
export async function handleFixtureReview(request,env,ctx,authenticateOwner){
 const u=new URL(request.url);
 if(!enabled(env)||u.origin!==env.EXCURSION_STAGING_ORIGIN||u.protocol!=='https:')return json({error:'not found'},404);
 const actor=await authenticateOwner(request);
 if(actor?.role!=='owner')return json({error:'forbidden'},403);
 if(request.method!=='GET')return json({error:'method not allowed'},405);
 try{return json(await env.RESERVATION_LOCK.get(env.RESERVATION_LOCK.idFromName(DRIVER_LOCK_KEY)).readFixtureRequest(actor),200)}catch{return json({error:'unavailable'},503)}
}
