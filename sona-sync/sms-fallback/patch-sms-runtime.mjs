import {patchSignedIngress} from './patch-signed-ingress.mjs';
function once(s,a,b){if(s.split(a).length!==2)throw Error('SMS runtime anchor mismatch: '+a.slice(0,80));return s.replace(a,()=>b)}
export function patchAvailabilityCoordinator(s){
 s=once(s,"import {planAvailability} from './sona-availability.mjs';","import {planAvailability} from './sona-availability.mjs';\nimport {applySmsEpoch,claimSms} from './sms-durable-claims.mjs';");
 s=once(s,"    const plan=planAvailability({...state,now});","    const plan=planAvailability({...state,now});\n    applySmsEpoch(state,view(state,plan));");
 const anchor="  inspect(){return this.#serial(async()=>{const s=await this.#read();const plan=planAvailability({...s,now:this.now()});return {status:s.status,...view(s,plan)}})}";
 return once(s,anchor,anchor+`
  // Private SMS projection; no Quo update or public disclosure. Recompute at
  // cutoff even if the regular reconciliation alarm has not fired yet.
  async #smsDuty(){const s=await this.#read(),v=view(s,planAvailability({...s,now:this.now()}));
    const oldRoute=s.smsRoute,oldEpoch=s.smsEpoch;
    const offDutyEpoch=applySmsEpoch(s,v);
    if(s.smsRoute!==oldRoute||s.smsEpoch!==oldEpoch)await this.storage.put(KEY,s);
    return {routing:v.routing,effectiveStatus:v.effectiveStatus,offDutyEpoch};
  }
  smsDuty(){return this.#serial(()=>this.#smsDuty())}
  smsClaim(input){return this.#serial(async()=>{const v=await this.#smsDuty();
    if(v.routing!=='off-duty'||!v.offDutyEpoch)return false;
    return claimSms(this.storage,input,v.offDutyEpoch,this.now());
  })}
`);
}
export function patchAvailabilityRuntime(s){
 const imports="import {syncAvailability} from './sona-availability.mjs';";
 s=once(s,imports,imports+`
import {handleOffDutySms} from './sms-fallback.mjs';
import {createQuoSmsAdapter} from './sms-quo-adapter.mjs';
import {smsRecipientDigest} from './sms-durable-claims.mjs';
const smsEnabled=e=>e.BRC_SMS_FALLBACK_ENABLED==='true'&&e.BRC_SMS_SOLE_RESPONDER_VERIFIED==='true'&&e.BRC_SONA_RPC_ENABLED==='true';
`);
 const anchor='  publicStatus(receipt){return this.coordinator.publicStatus(receipt)}';
 s=once(s,anchor,anchor+`
  async handleOrdinarySms(event){
    const e=this.env;
    if(!smsEnabled(e)||event?.inboxId!==e.QUO_INBOX_ID||!e.SONA_RESERVATION_LOOKUP)return 'disabled';
    try{
      const adapter=createQuoSmsAdapter({apiKey:e.QUO_API_KEY,inboxId:e.QUO_INBOX_ID,businessPhone:event.businessPhone});
      return await handleOffDutySms({event,enabled:true,soleResponderVerified:true,
        getDuty:()=>this.coordinator.smsDuty(),
        hasProtectedReservation:p=>e.SONA_RESERVATION_LOOKUP.protectedSmsReservation(p,event.riderId),
        claimOnce:input=>this.coordinator.smsClaim(input),
        recipientKey:p=>smsRecipientDigest(e.BIGRED_ADMIN_SECRET,p),
        getRecentOutbound:adapter.getRecentOutbound,
        send:adapter.send});
    }catch{return 'unavailable'}
  }
`);
 const a='  inspect(){return this.#stub().inspect()}';
 return once(s,a,a+`
  smsFallbackEnabled(){return smsEnabled(this.env)}
  handleOrdinarySms(event){if(!smsEnabled(this.env))return 'disabled';return this.#stub().handleOrdinarySms(event)}
`);
}
export function patchPrivateGateway(s){
 const a=' computeRoute(kind,input){return computePrivateRoute(this.env,kind,input);}';
 return once(s,a,a+`
 async smsFallbackEnabled(){return this.env.BRC_SONA_SYNC_ENABLED==='true'&&await this.env.SONA_AVAILABILITY_RPC.smsFallbackEnabled()===true}
 async handleOrdinarySms(event){if(!await this.smsFallbackEnabled())return 'disabled';return this.env.SONA_AVAILABILITY_RPC.handleOrdinarySms(event)}
`);
}
export function patchRiderAuth(s){
 const a='acceptVerifiedMessage:verifier.acceptVerifiedMessage,now});';
 return once(s,a,`acceptVerifiedMessage:verifier.acceptVerifiedMessage,
  acceptOrdinaryRideMessage:async event=>{
   if(!env.PRIVATE_ROUTING||await env.PRIVATE_ROUTING.smsFallbackEnabled()!==true)return;
   const profile=await identities.resolveExistingRider(event.phone);
   if(profile&&(profile.phone!==event.phone||!/^rider-[A-Za-z0-9_-]{1,122}$/.test(profile.riderId)))return;
   await env.PRIVATE_ROUTING.handleOrdinarySms({...event,riderId:profile?.riderId??null,inboxId:env.QUO_INBOX_ID,businessPhone:env.QUO_BUSINESS_PHONE});
  },now});`);
}
export function patchBookingRuntime(s){
 s=once(s,"import {readSonaReservationWindow,listSonaReservationWindows} from './sona-reservation-window.mjs';","import {readSonaReservationWindow,listSonaReservationWindows} from './sona-reservation-window.mjs';\nimport {protectedSmsReservation} from './sms-reservation-guard.mjs';");
 const a=" listSonaReservationWindows(){if(!standardReady(this.bindings))throw Error('Reservation lookup disabled');return listSonaReservationWindows(this.impl.sql)}";
 s=once(s,a,a+`
 protectedSmsReservation(phone,riderId){if(!standardReady(this.bindings))return null;return protectedSmsReservation(this.impl.sql,phone,riderId)}
`);
 const b=" listWindows(){if(!standardReady(this.env))throw Error('Reservation lookup disabled');return this.env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).listSonaReservationWindows()}";
 return once(s,b,b+`
 protectedSmsReservation(phone,riderId){if(!standardReady(this.env))return null;return this.env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).protectedSmsReservation(phone,riderId)}
`);
}
export {patchSignedIngress};
