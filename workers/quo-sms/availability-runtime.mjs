import {readQuoPreflight} from './quo-preflight.mjs';
import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {AvailabilityCoordinator} from './availability-coordinator.mjs';
import {syncAvailability} from './sona-availability.mjs';
import {handleOffDutySms} from './sms-fallback.mjs';
import {handleReturningSms,explicitReturningRide,isReturningAcceptanceText,matchesReturningAcceptance,returningDiagnostic} from './sms-returning-fallback.mjs';
import {probeReturningSms} from './sms-returning-preflight.mjs';
import {createQuoSmsAdapter} from './sms-quo-adapter.mjs';
import {smsRecipientDigest} from './sms-durable-claims.mjs';
import {ReturningQueue} from './sms-returning-queue.mjs';
const returningArmed=e=>e.BRC_SMS_RETURNING_FALLBACK_ENABLED==='true'||Boolean(e.BRC_SMS_RETURNING_TEST_CONFIG);
const smsEnabled=e=>e.BRC_SMS_FALLBACK_ENABLED==='true'&&e.BRC_SMS_SOLE_RESPONDER_VERIFIED==='true'&&e.BRC_SONA_RPC_ENABLED==='true';

// Logging is best-effort and cannot change the dispatch or claim outcome.
function reportReturningOutcome(stage,outcome){
  try{console.info('brc-returning-sms-outcome',...returningDiagnostic(stage,outcome))}catch{}
}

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
    this.queue=new ReturningQueue(ctx.storage);
    this.processingReturning=false;
    this.coordinator=new AvailabilityCoordinator({storage:ctx.storage,morningEnabled:env.BRC_SONA_MORNING_ENABLED==='true',verifyReservation:id=>{if(env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true'||!env.SONA_RESERVATION_LOOKUP)throw Error('Reservation lookup unavailable');return env.SONA_RESERVATION_LOOKUP.readWindow(id)},sync:plan=>syncAvailability({
      plan,inboxId:env.QUO_INBOX_ID,apiKey:env.QUO_API_KEY,fetcher:quoFetch,
      enabled:env.BRC_SONA_LIVE_ENABLED==='true',expiryCleanupReady:env.BRC_SONA_EXPIRY_READY==='true'
    })});
  }
  recordStatus(event){return this.coordinator.recordStatus(event)}
  morningTransition(){return this.coordinator.morningTransition()}
  approveReservation(id){return this.coordinator.approveReservation(id)}
  #queueInstance(){return this.ctx.id.toString()===this.env.SONA_AVAILABILITY.idFromName('returning-queue:'+this.env.QUO_INBOX_ID).toString()}
  async alarm(){
    if(!this.#queueInstance())return this.coordinator.alarm();
    this.processingReturning=true;
    try{
      const jobs=await this.queue.takeDue();
      if(!smsEnabled(this.env))return;
      // No retries of dequeued work; the canonical inbox owns all send claims.
      for(const job of jobs){
        try{await this.env.SONA_AVAILABILITY.getByName(this.env.QUO_INBOX_ID).processReturning(job)}catch{reportReturningOutcome('queue-rpc','unavailable')}
      }
    }finally{this.processingReturning=false}
  }
  async returningQueueStatus(){
    if(!this.#queueInstance())throw Error('Wrong queue object');
    const state=await this.queue.inspect();
    return {...state,processing:this.processingReturning,armed:returningArmed(this.env)};
  }
  async drainReturningQueue(){
    if(!this.#queueInstance()||returningArmed(this.env)||this.processingReturning)return {ok:false,reason:'armed-or-processing'};
    const state=await this.queue.drain();
    return {ok:state.pending===0&&!state.alarmScheduled&&!this.processingReturning,...state,processing:this.processingReturning,armed:returningArmed(this.env)};
  }
  enqueueReturning(job){if(!this.#queueInstance()||!returningArmed(this.env))return 'excluded';return this.queue.enqueue(job)}
  async processReturning(job){
    const e=this.env;
    let stage='gate',outcome='unavailable';
    try{
      if(this.#queueInstance()||!smsEnabled(e)||!e.SONA_RESERVATION_LOOKUP)return outcome='disabled';
      stage='deadline';
      if(!Number.isSafeInteger(job?.dueAt)||Date.now()<job.dueAt||Date.now()-job.eventAt>300000)return outcome='excluded';
      stage='adapter';
      const adapter=createQuoSmsAdapter({apiKey:e.QUO_API_KEY,inboxId:e.QUO_INBOX_ID,businessPhone:job.businessPhone});
      stage='inbound-read';
      const inbound=await adapter.readInbound(job.id);
      if(!inbound)return outcome='unverified-thread';
      stage='inbound-time';
      if(inbound.eventAt!==job.eventAt)return outcome='unverified-thread';
      stage='recipient-proof';
      if(await smsRecipientDigest(e.BIGRED_ADMIN_SECRET,inbound.phone)!==job.recipient)return outcome='unverified-thread';
      stage='content-proof';
      if(await smsRecipientDigest(e.BIGRED_ADMIN_SECRET,JSON.stringify([inbound.phone,inbound.text]))!==job.digest)return outcome='unverified-thread';
      const event={...inbound,riderId:job.riderId};
      const test=isReturningAcceptanceText(event.text);
      stage='challenge-gate';
      if(test?!await matchesReturningAcceptance(event,e.BRC_SMS_RETURNING_TEST_CONFIG):e.BRC_SMS_RETURNING_FALLBACK_ENABLED!=='true')return outcome='disabled';
      stage='decision';
      return outcome=await handleReturningSms({event,enabled:true,getDuty:async()=>{
        stage='duty';
        const duty=await this.coordinator.smsDuty();return duty.onDutyEpoch===job.epoch?duty:null;
      },hasProtectedReservation:p=>{stage='reservation';return e.SONA_RESERVATION_LOOKUP.protectedSmsReservation(p,job.riderId)},claimOnce:i=>{stage='claim';return this.coordinator.smsClaim(i)},recipientKey:p=>{stage='recipient-key';return smsRecipientDigest(e.BIGRED_ADMIN_SECRET,p)},getRecentOutbound:async (...args)=>{
        stage='outbound-read';
        const recent=await adapter.getRecentOutbound(...args);
        if(recent===true)stage='outbound-recent';
        else if(recent!==false)stage='outbound-unknown';
        return recent;
      },returningThreadEvidence:event=>{stage='thread';return adapter.returningThreadEvidence(event,{ownerAcceptance:test})},send:async message=>{
        stage='send-challenge';
        if(test&&!await matchesReturningAcceptance(event,e.BRC_SMS_RETURNING_TEST_CONFIG))throw Error('Acceptance window closed');
        stage='provider-send';
        return adapter.send(message);
      }});
    }catch{return outcome='unavailable'}
    finally{reportReturningOutcome(stage,outcome)}
  }
  async #scheduleReturning(event,adapter,test){
    const e=this.env;
    if(!explicitReturningRide(event.text))return 'excluded';
    const duty=await this.coordinator.smsDuty();
    if(!duty.verified||duty.routing!=='on-duty'||!duty.onDutyEpoch)return 'not-on-duty';
    if(await e.SONA_RESERVATION_LOOKUP.protectedSmsReservation(event.phone,event.riderId)!==false)return 'protected';
    if(await adapter.returningThreadEvidence(event,{ownerAcceptance:test})!==true)return 'unverified-thread';
    return e.SONA_AVAILABILITY.getByName('returning-queue:'+e.QUO_INBOX_ID).enqueueReturning({
      id:event.id,eventAt:event.eventAt,businessPhone:event.businessPhone,riderId:event.riderId??null,epoch:duty.onDutyEpoch,
      recipient:await smsRecipientDigest(e.BIGRED_ADMIN_SECRET,event.phone),
      digest:await smsRecipientDigest(e.BIGRED_ADMIN_SECRET,JSON.stringify([event.phone,event.text]))
    });
  }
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
        return this.#scheduleReturning(event,adapter,true);
      }
      const off=await handleOffDutySms({...shared,enabled:true,soleResponderVerified:true});
      if(off!=='not-off-duty')return off;
      return e.BRC_SMS_RETURNING_FALLBACK_ENABLED==='true'?this.#scheduleReturning(event,adapter,false):'disabled';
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
  #queueStub(){
    if(this.env.BRC_SONA_RPC_ENABLED!=='true'||this.env.BRC_SONA_PREFLIGHT_ENABLED!=='true'||!this.env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(this.env.QUO_INBOX_ID??''))throw Error('Queue controls unavailable');
    return this.env.SONA_AVAILABILITY.getByName('returning-queue:'+this.env.QUO_INBOX_ID)
  }
  returningQueueStatus(){return this.#queueStub().returningQueueStatus()}
  drainReturningQueue(){if(returningArmed(this.env))return {ok:false,reason:'armed-or-processing'};return this.#queueStub().drainReturningQueue()}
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
