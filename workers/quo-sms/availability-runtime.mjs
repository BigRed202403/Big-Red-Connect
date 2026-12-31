import {readQuoPreflight} from './quo-preflight.mjs';
import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {AvailabilityCoordinator} from './availability-coordinator.mjs';
import {syncAvailability} from './sona-availability.mjs';
import {handleOffDutySms} from './sms-fallback.mjs';
import {handleReturningSms,isReturningAcceptanceText,matchesReturningAcceptance} from './sms-returning-fallback.mjs';
import {probeReturningSms} from './sms-returning-preflight.mjs';
import {createQuoSmsAdapter} from './sms-quo-adapter.mjs';
import {smsRecipientDigest} from './sms-durable-claims.mjs';
const smsEnabled=e=>e.BRC_SMS_FALLBACK_ENABLED==='true'&&e.BRC_SMS_SOLE_RESPONDER_VERIFIED==='true'&&e.BRC_SONA_RPC_ENABLED==='true';

// The deployed Workers runtime rejected the original fetch options. Use a portable
// AbortController with a bounded timer; callers reject non-2xx responses and never follow redirects.
async function quoFetch(url,options){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),10000);
 try{return await fetch(url,{...options,redirect:'manual',signal:controller.signal})}
 finally{clearTimeout(timer)}
}
// Export both classes from the existing quo-sms Worker main module. No public fetch route.
export class SonaAvailabilityState extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.coordinator=new AvailabilityCoordinator({storage:ctx.storage,morningEnabled:env.BRC_SONA_MORNING_ENABLED==='true',verifyReservation:id=>{if(env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true'||!env.SONA_RESERVATION_LOOKUP)throw Error('Reservation lookup unavailable');return env.SONA_RESERVATION_LOOKUP.readWindow(id)},sync:plan=>syncAvailability({
      plan,inboxId:env.QUO_INBOX_ID,apiKey:env.QUO_API_KEY,fetcher:quoFetch,
      enabled:env.BRC_SONA_LIVE_ENABLED==='true',expiryCleanupReady:env.BRC_SONA_EXPIRY_READY==='true'
    })});
  }
  recordStatus(event){return this.coordinator.recordStatus(event)}
  morningTransition(){return this.coordinator.morningTransition()}
  approveReservation(id){return this.coordinator.approveReservation(id)}
  alarm(){return this.coordinator.alarm()}
  inspect(){return this.coordinator.inspect()}
  publicStatus(receipt){return this.coordinator.publicStatus(receipt)}
  async handleOrdinarySms(event){
    const e=this.env;
    if(!smsEnabled(e)||event?.inboxId!==e.QUO_INBOX_ID||!e.SONA_RESERVATION_LOOKUP)return 'disabled';
    try{
      const adapter=createQuoSmsAdapter({apiKey:e.QUO_API_KEY,inboxId:e.QUO_INBOX_ID,businessPhone:event.businessPhone});
      const shared={event,
        getDuty:()=>this.coordinator.smsDuty(),
        hasProtectedReservation:p=>e.SONA_RESERVATION_LOOKUP.protectedSmsReservation(p,event.riderId),
        claimOnce:input=>this.coordinator.smsClaim(input),
        recipientKey:p=>smsRecipientDigest(e.BIGRED_ADMIN_SECRET,p),
        getRecentOutbound:adapter.getRecentOutbound,
        send:adapter.send};
      // Reserved acceptance messages cannot fall through to either automated
      // acknowledgement, even after expiry or with a wrong phone/challenge.
      if(isReturningAcceptanceText(event.text)){
        if(!await matchesReturningAcceptance(event,e.BRC_SMS_RETURNING_TEST_CONFIG))return 'excluded';
        return handleReturningSms({...shared,enabled:true,returningThreadEvidence:event=>adapter.returningThreadEvidence(event,{ownerAcceptance:true}),send:async message=>{
          if(!await matchesReturningAcceptance(event,e.BRC_SMS_RETURNING_TEST_CONFIG))throw Error('Acceptance window closed');
          return adapter.send(message);
        }});
      }
      const off=await handleOffDutySms({...shared,enabled:true,soleResponderVerified:true});
      if(off!=='not-off-duty')return off;
      return handleReturningSms({...shared,enabled:e.BRC_SMS_RETURNING_FALLBACK_ENABLED==='true',returningThreadEvidence:adapter.returningThreadEvidence});
    }catch{return 'unavailable'}
  }

}
export class PrivateSonaAvailability extends WorkerEntrypoint {
  #stub(){if(this.env.BRC_SONA_RPC_ENABLED!=='true'||!this.env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(this.env.QUO_INBOX_ID??''))throw Error('Sona availability unavailable');return this.env.SONA_AVAILABILITY.getByName(this.env.QUO_INBOX_ID)}
  async preflight(){
    const config={enabled:this.env.BRC_SONA_PREFLIGHT_ENABLED==='true',inboxId:this.env.QUO_INBOX_ID,apiKey:this.env.QUO_API_KEY,fetcher:quoFetch};
    const result=await readQuoPreflight(config);
    if(result.status!=='verified')return result;
    return {...result,returningSchema:await probeReturningSms(config),returningEnabled:this.env.BRC_SMS_RETURNING_FALLBACK_ENABLED==='true'};
  }
  recordStatus(event){return this.#stub().recordStatus(event)}
  listReservations(){if(this.env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true'||this.env.BRC_SONA_RPC_ENABLED!=='true'||!this.env.SONA_RESERVATION_LOOKUP)throw Error('Reservation lookup disabled');return this.env.SONA_RESERVATION_LOOKUP.listWindows()}
  approveReservation(id){if(this.env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true')throw Error('Reservation override disabled');return this.#stub().approveReservation(id)}
  inspect(){return this.#stub().inspect()}
  smsFallbackEnabled(){return smsEnabled(this.env)}
  handleOrdinarySms(event){if(!smsEnabled(this.env))return 'disabled';return this.#stub().handleOrdinarySms(event)}

}

// Separate least-privilege service entrypoint. It cannot update availability or bookings.
export class PublicSonaStatus extends WorkerEntrypoint {
  publicStatus(receipt){
    if(this.env.BRC_SONA_PUBLIC_STATUS_ENABLED!=='true'||!this.env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(this.env.QUO_INBOX_ID??''))return {status:'offline'};
    return this.env.SONA_AVAILABILITY.getByName(this.env.QUO_INBOX_ID).publicStatus(receipt);
  }
}
