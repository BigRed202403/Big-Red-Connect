import {POLICY} from './domain.mjs';
import {riderPreview,riderTerms} from './rider-request.mjs';
const json=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
// Fixed synthetic itinerary and pricing scenario; no booking or payment mutation.
export async function fixtureFarePreview(request,actor,riderId,nowMs=Date.now()){
 if(actor?.role!=='rider'||actor.id!==riderId)return json({error:'unauthorized'},401);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return json({error:'JSON required'},415);
 const reader=request.body?.getReader();if(!reader)return json({error:'invalid input'},400);
 try{
  const decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256){await reader.cancel();return json({error:'invalid input'},400)}raw+=decoder.decode(value,{stream:true})}
  const d=JSON.parse(raw+decoder.decode());
  if(!d||Object.keys(d).length!==2||!Object.hasOwn(d,'durationMinutes')||!Object.hasOwn(d,'passengers')||!Number.isSafeInteger(d.durationMinutes)||d.durationMinutes<60||d.durationMinutes>480||d.durationMinutes%15!==0||!Number.isSafeInteger(d.passengers)||d.passengers<1||d.passengers>4)return json({error:'invalid input'},400);
  const v=riderPreview({...d,pickupMs:nowMs+86400000,itinerary:{type:'private',pickup:'Synthetic pickup',dropoff:'Synthetic dropoff',description:'Sandbox preview'}},{nowMs,highDemand:false,pickupFeeCents:0});
  return json({...v,scenario:'standard_minimum_no_pickup_fee',policyVersion:POLICY.version,terms:riderTerms,bookingCreated:false,paymentCreated:false},200);
 }catch{return json({error:'invalid input'},400)}
 finally{reader.releaseLock()}
}
