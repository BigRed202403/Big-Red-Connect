import {planAvailability,morningWindow} from './sona-availability.mjs';
import {applySmsEpoch,claimSms} from './sms-durable-claims.mjs';
const KEY='sona-availability-state-v1';
const initial=()=>({status:'offline',mode:null,shiftStartedAt:null,eventAt:0,reservationOverride:null,overrideAt:0,lastSync:'pending'});
const retryMs=300000;
const leaseMs=300000,refreshMs=240000;
const bookingId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const validWindow=(w,id,now)=>w?.bookingId===id&&validTime(w.startsAt)&&validTime(w.endsAt)&&w.endsAt>w.startsAt&&w.endsAt>now&&w.endsAt-w.startsAt<=26*3600000;
const validTime=x=>Number.isSafeInteger(x)&&x>0;
function view(s,plan){
  const routing=plan.reason==='on-duty'||plan.reason==='reservation-override'?'on-duty':'off-duty';
  const verified=['updated','unchanged'].includes(s.lastSync);
  const lastSync=verified&&s.lastAppliedHours!==JSON.stringify(plan.businessHours)?'pending':s.lastSync;
  return {manualStatus:s.status,operatingMode:plan.morning?'non-driving':s.mode,effectiveStatus:routing==='on-duty'?'online':plan.reason==='limited-availability'?'away':'offline',lastSync,reservationApproval:s.reservationApproval??null,reason:plan.reason,expiresAt:plan.expiresAt,shiftExpiresAt:plan.shiftExpiresAt,routing};
}
// One instance per inbox. All status and alarm operations pass through the same serial queue.
export class AvailabilityCoordinator {
  #tail=Promise.resolve();
  constructor({storage,sync,verifyReservation,now=Date.now,morningEnabled=false}){this.storage=storage;this.sync=sync;this.now=now;this.verifyReservation=verifyReservation;this.morningEnabled=morningEnabled}
  #plan(s,now){
    // Keep the exact last manual receipt unchanged. An automatic morning
    // projection is subordinate to any newer manual receipt, so it never
    // performs a competing write to the eventually consistent status KV.
    if(this.morningEnabled&&validTime(s.morningAt)&&s.eventAt<s.morningAt){
      return {...planAvailability({...s,status:'away',mode:'non-driving',shiftStartedAt:s.morningAt,reservationOverride:null,now}),morning:true};
    }
    return planAvailability({...s,now});
  }
  morningTransition(){return this.#serial(async()=>{
    if(!this.morningEnabled)return {status:'disabled'};
    const now=this.now(),at=morningWindow(now);
    if(at===null)return {status:'outside-window'};
    const s=await this.#read();
    if(!validTime(s.eventAt)||s.eventAt>=at)return {status:'newer-or-unknown-receipt'};
    if(s.morningAt===at){
      if(['updated','unchanged'].includes(s.lastSync))return {status:'duplicate'};
      return this.#reconcile(s);
    }
    const plan=this.#plan(s,now);
    if(view(s,plan).effectiveStatus!=='offline'||s.reservationApproval?.endsAt>now||s.reservationOverride?.endsAt>now)return {status:'protected'};
    s.morningAt=at;
    return this.#reconcile(s);
  })}
  #serial(fn){const next=this.#tail.then(fn,fn);this.#tail=next.catch(()=>{});return next}
  async #read(){return await this.storage.get(KEY)??initial()}
  async #save(state,alarm){
    // Arm the recovery alarm before exposing any new desired state to Quo.
    await this.storage.setAlarm(alarm);
    await this.storage.put(KEY,state);
  }
  async #reconcile(state){
    let now=this.now(),reservationCheck=Infinity;
    if(state.reservationApproval){
      const approved=state.reservationApproval;
      state.reservationOverride=null;
      if(approved.endsAt<=now){state.reservationApproval=null;}
      else if(state.status==='online'){
        if(approved.startsAt>now)reservationCheck=approved.startsAt;
        else{
          let actual,failed=false;
          try{actual=await this.verifyReservation(approved.bookingId)}catch{failed=true}
          now=this.now();
          if(failed){reservationCheck=Math.min(now+refreshMs,approved.endsAt)}
          else if(!validWindow(actual,approved.bookingId,now)||actual.startsAt!==approved.startsAt||actual.endsAt!==approved.endsAt){state.reservationApproval=null}
          else{
            // A short, independently expiring lease bounds exposure if cancellation or a lookup outage occurs.
            state.reservationOverride={confirmed:true,ownerApproved:true,startsAt:Math.max(approved.startsAt,now-60000),endsAt:Math.min(approved.endsAt,now+leaseMs)};
            reservationCheck=Math.min(now+refreshMs,approved.endsAt);
          }
        }
      }
    }
    const plan=this.#plan(state,now);
    applySmsEpoch(state,view(state,plan));
    const future=state.status==='online'&&state.reservationOverride?.startsAt>now?state.reservationOverride.startsAt:Infinity;
    const boundary=Math.min(plan.expiresAt??Infinity,plan.shiftExpiresAt??Infinity,future,reservationCheck);
    // Leave a recovery alarm in place throughout the network request.
    await this.#save(state,Math.min(now+retryMs,boundary));
    let result;
    try{result=await this.sync(plan);if(!['updated','unchanged','dry-run'].includes(result?.status))throw Error('invalid result')}
    catch{state.lastSync='retry-pending';await this.#save(state,Math.min(this.now()+retryMs,boundary>this.now()?boundary:Infinity));return {status:'retry-pending',...view(state,plan)}}
    state.lastSync=result.status;
    state.lastAppliedHours=['updated','unchanged'].includes(result.status)?JSON.stringify(plan.businessHours):null;
    await this.storage.put(KEY,state);
    if(Number.isFinite(boundary))await this.storage.setAlarm(Math.max(boundary,this.now()+1));
    else await this.storage.deleteAlarm();
    return {status:result.status,...view(state,this.#plan(state,this.now()))};
  }
  recordStatus(event){return this.#serial(async()=>{
    const now=this.now(),{status,mode,eventAt}=event??{};
    if(!['online','away','offline'].includes(status)||!validTime(eventAt)||eventAt>now+5000)throw Error('invalid trusted status receipt');
    if(mode!=null&&(status==='offline'||!['driving','non-driving'].includes(mode)))throw Error('invalid operating mode');
    const s=await this.#read();
    if(eventAt<s.eventAt)return {status:'stale'};
    if(eventAt===s.eventAt){
      if(status!==s.status||(mode!=null&&mode!==s.mode))throw Error('conflicting status receipt');
      return this.#reconcile(s);
    }
    // A later manual receipt wins; inherit the active non-driving shift only
    // for an ordinary status toggle, not a new explicitly selected mode.
    if(this.#plan(s,now).morning){
      if(this.#plan(s,now).reason==='limited-availability'){
        s.status='away';s.mode='non-driving';s.shiftStartedAt=s.morningAt;
      }
      delete s.morningAt;
    }
    // Manual availability is independent of the shift mode. An explicit mode
    // change starts a new shift; ordinary Online/Away toggles never extend it.
    if(status==='offline'){
      s.shiftStartedAt=null;
      s.mode=null;
      s.reservationOverride=null; // clear routing permission, not the reservation itself
      s.reservationApproval=null;
    }else if(s.status==='offline'||s.shiftStartedAt===null||!s.mode){
      s.mode=mode??(status==='online'?'driving':'non-driving');
      s.shiftStartedAt=Math.min(eventAt,now);
    }else if(mode!=null&&(mode!==s.mode||!this.#plan(s,now).shiftExpiresAt)){
      s.mode=mode;
      s.shiftStartedAt=Math.min(eventAt,now);
    }
    s.status=status;s.eventAt=eventAt;
    return this.#reconcile(s);
  })}
  // Only a trusted server-side booking/owner authorizer may call this method.
  // Future windows wake the object at their start; cancellation replaces the window with null.
  recordOverride(event){return this.#serial(async()=>{
    const {eventAt,window}=event??{},now=this.now();
    if(!validTime(eventAt)||eventAt>now+5000||!(window===null||(window?.confirmed===true&&window?.ownerApproved===true&&validTime(window.startsAt)&&validTime(window.endsAt)&&window.endsAt>window.startsAt&&window.endsAt-window.startsAt<=26*3600000)))throw Error('invalid authorized override');
    const s=await this.#read();
    if(eventAt<=s.overrideAt)return {status:'stale'};
    s.overrideAt=eventAt;s.reservationOverride=window&&{confirmed:true,ownerApproved:true,startsAt:window.startsAt,endsAt:window.endsAt};
    return this.#reconcile(s);
  })}
  // The owner authorizes exactly one confirmed booking ID; caller cannot supply times.
  approveReservation(id){return this.#serial(async()=>{
    const s=await this.#read(),now=this.now();
    if(id===null){s.reservationApproval=null;s.reservationOverride=null;return this.#reconcile(s)}
    if(!bookingId(id)||s.status==='offline'||typeof this.verifyReservation!=='function')return {status:'not-approved'};
    let actual;try{actual=await this.verifyReservation(id)}catch{return {status:'not-approved'}}
    if(!validWindow(actual,id,this.now()))return {status:'not-approved'};
    s.reservationApproval={bookingId:id,startsAt:actual.startsAt,endsAt:actual.endsAt};
    s.reservationOverride=null;
    return this.#reconcile(s);
  })}
  alarm(){return this.#serial(async()=>this.#reconcile(await this.#read()))}
  // Read-only public projection: no new write, no Quo call, no shift metadata returned.
  // Read persisted desired state without waiting for the Quo network synchronization queue.
  async publicStatus(receipt){
    const s=await this.#read();
    const eventAt=Date.parse(receipt?.lastUpdated);
    if(!['online','away','offline'].includes(receipt?.status)||!validTime(eventAt)||eventAt!==s.eventAt||receipt.status!==s.status)return {status:'offline'};
    const plan=this.#plan(s,this.now()),effective=view(s,plan);
    if(plan.morning&&effective.effectiveStatus==='away')return ['updated','unchanged'].includes(effective.lastSync)?{status:'away',morning:true,effectiveAt:s.morningAt}:{status:'offline'};
    if(effective.effectiveStatus==='online'&&!['updated','unchanged'].includes(effective.lastSync))return {status:'offline'};
    return {status:effective.effectiveStatus};
  }
  inspect(){return this.#serial(async()=>{const s=await this.#read();const plan=this.#plan(s,this.now());return {status:s.status,...view(s,plan)}})}
  // Private SMS projection; no Quo update or public disclosure. Recompute at
  // cutoff even if the regular reconciliation alarm has not fired yet.
  async #smsDuty(){const s=await this.#read(),v=view(s,this.#plan(s,this.now()));
    const oldRoute=s.smsRoute,oldEpoch=s.smsEpoch;
    const offDutyEpoch=applySmsEpoch(s,v);
    if(s.smsRoute!==oldRoute||s.smsEpoch!==oldEpoch)await this.storage.put(KEY,s);
    const verified=['updated','unchanged'].includes(v.lastSync);
    const onDutyEpoch=v.reason==='on-duty'&&verified&&validTime(s.shiftStartedAt)?'on-'+s.shiftStartedAt:null;
    return {routing:v.routing,effectiveStatus:v.effectiveStatus,offDutyEpoch,onDutyEpoch,verified};
  }
  smsDuty(){return this.#serial(()=>this.#smsDuty())}
  smsClaim(input){return this.#serial(async()=>{const v=await this.#smsDuty();
    if(v.routing==='on-duty'&&v.onDutyEpoch&&input?.epoch===v.onDutyEpoch)
      return claimSms(this.storage,input,v.onDutyEpoch,this.now(),'on-duty');
    if(v.routing!=='off-duty'||!v.offDutyEpoch)return false;
    return claimSms(this.storage,input,v.offDutyEpoch,this.now());
  })}

}
