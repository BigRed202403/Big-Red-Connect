import {planAvailability} from './sona-availability.mjs';
const KEY='sona-availability-state-v1';
const initial=()=>({status:'offline',mode:null,shiftStartedAt:null,eventAt:0,reservationOverride:null,overrideAt:0,lastSync:'pending'});
const retryMs=300000;
const validTime=x=>Number.isSafeInteger(x)&&x>0;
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
    const future=state.reservationOverride?.startsAt>now?state.reservationOverride.startsAt:Infinity;
    const boundary=Math.min(plan.expiresAt??Infinity,future);
    // Leave a recovery alarm in place throughout the network request.
    await this.#save(state,Math.min(now+retryMs,boundary));
    let result;
    try{result=await this.sync(plan);if(!['updated','unchanged','dry-run'].includes(result?.status))throw Error('invalid result')}
    catch{state.lastSync='retry-pending';await this.#save(state,Math.min(this.now()+retryMs,boundary>this.now()?boundary:Infinity));return {status:'retry-pending',reason:plan.reason}}
    state.lastSync=result.status;
    await this.storage.put(KEY,state);
    if(Number.isFinite(boundary))await this.storage.setAlarm(Math.max(boundary,this.now()+1));
    else await this.storage.deleteAlarm();
    return {status:result.status,reason:plan.reason,expiresAt:plan.expiresAt};
  }
  recordStatus(event){return this.#serial(async()=>{
    const now=this.now(),{status,mode,eventAt}=event??{};
    if(!['online','away','offline'].includes(status)||!validTime(eventAt)||eventAt>now+5000)throw Error('invalid trusted status receipt');
    if(status==='online'&&!['driving','non-driving'].includes(mode))throw Error('explicit online mode required');
    const s=await this.#read();
    if(eventAt<s.eventAt)return {status:'stale'};
    if(eventAt===s.eventAt){
      if(status!==s.status||(status==='online'&&mode!==s.mode))throw Error('conflicting status receipt');
      return this.#reconcile(s);
    }
    // Re-saving an active online state, including after cutoff, cannot extend the original shift.
    if(status==='online'&&(s.status!=='online'||s.mode!==mode))s.shiftStartedAt=Math.min(eventAt,now);
    else if(status!=='online')s.shiftStartedAt=null;
    s.status=status;s.mode=status==='online'?mode:null;s.eventAt=eventAt;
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
  inspect(){return this.#serial(async()=>{const s=await this.#read();return {status:s.status,lastSync:s.lastSync,reason:planAvailability({...s,now:this.now()}).reason}})}
}
