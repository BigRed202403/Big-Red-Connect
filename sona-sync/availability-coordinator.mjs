import {planAvailability} from './sona-availability.mjs';
const KEY='sona-availability-state-v1';
const initial=()=>({status:'offline',mode:null,shiftStartedAt:null,eventAt:0,reservationOverride:null,overrideAt:0,lastSync:'pending'});
const retryMs=300000;
const validTime=x=>Number.isSafeInteger(x)&&x>0;
function view(s,plan){
  const routing=plan.reason==='on-duty'||plan.reason==='reservation-override'?'on-duty':'off-duty';
  const verified=['updated','unchanged'].includes(s.lastSync);
  const lastSync=verified&&s.lastAppliedHours!==JSON.stringify(plan.businessHours)?'pending':s.lastSync;
  return {manualStatus:s.status,operatingMode:s.mode,effectiveStatus:routing==='on-duty'?'online':plan.reason==='limited-availability'?'away':'offline',lastSync,reason:plan.reason,expiresAt:plan.expiresAt,shiftExpiresAt:plan.shiftExpiresAt,routing};
}
// One instance per inbox. All status and alarm operations pass through the same serial queue.
export class AvailabilityCoordinator {
  #tail=Promise.resolve();
  constructor({storage,sync,now=Date.now}){this.storage=storage;this.sync=sync;this.now=now}
  #serial(fn){const next=this.#tail.then(fn,fn);this.#tail=next.catch(()=>{});return next}
  async #read(){return await this.storage.get(KEY)??initial()}
  async #save(state,alarm){
    // Arm the recovery alarm before exposing any new desired state to Quo.
    await this.storage.setAlarm(alarm);
    await this.storage.put(KEY,state);
  }
  async #reconcile(state){
    const now=this.now();
    const plan=planAvailability({...state,now});
    const future=state.status==='online'&&state.reservationOverride?.startsAt>now?state.reservationOverride.startsAt:Infinity;
    const boundary=Math.min(plan.expiresAt??Infinity,plan.shiftExpiresAt??Infinity,future);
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
    return {status:result.status,...view(state,planAvailability({...state,now:this.now()}))};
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
    // Manual availability is independent of the shift mode. An explicit mode
    // change starts a new shift; ordinary Online/Away toggles never extend it.
    if(status==='offline'){
      s.shiftStartedAt=null;
      s.mode=null;
      s.reservationOverride=null; // clear routing permission, not the reservation itself
    }else if(s.status==='offline'||s.shiftStartedAt===null||!s.mode){
      s.mode=mode??(status==='online'?'driving':'non-driving');
      s.shiftStartedAt=Math.min(eventAt,now);
    }else if(mode!=null&&mode!==s.mode){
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
  alarm(){return this.#serial(async()=>this.#reconcile(await this.#read()))}
  // Read-only public projection: no new write, no Quo call, no shift metadata returned.
  // Read persisted desired state without waiting for the Quo network synchronization queue.
  async publicStatus(receipt){
    const s=await this.#read();
    const eventAt=Date.parse(receipt?.lastUpdated);
    if(!['online','away','offline'].includes(receipt?.status)||!validTime(eventAt)||eventAt!==s.eventAt||receipt.status!==s.status)return {status:'offline'};
    return {status:view(s,planAvailability({...s,now:this.now()})).effectiveStatus};
  }
  inspect(){return this.#serial(async()=>{const s=await this.#read();const plan=planAvailability({...s,now:this.now()});return {status:s.status,...view(s,plan)}})}
}
