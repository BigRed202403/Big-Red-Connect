import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {AvailabilityCoordinator} from './availability-coordinator.mjs';
import {syncAvailability} from './sona-availability.mjs';
// Export both classes from the existing quo-sms Worker main module. No public fetch route.
export class SonaAvailabilityState extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.coordinator=new AvailabilityCoordinator({storage:ctx.storage,sync:plan=>syncAvailability({
      plan,inboxId:env.QUO_INBOX_ID,apiKey:env.QUO_API_KEY,fetcher:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(10000)}),
      enabled:env.BRC_SONA_LIVE_ENABLED==='true',expiryCleanupReady:env.BRC_SONA_EXPIRY_READY==='true'
    })});
  }
  recordStatus(event){return this.coordinator.recordStatus(event)}
  recordOverride(event){return this.coordinator.recordOverride(event)}
  alarm(){return this.coordinator.alarm()}
  inspect(){return this.coordinator.inspect()}
  publicStatus(receipt){return this.coordinator.publicStatus(receipt)}
}
export class PrivateSonaAvailability extends WorkerEntrypoint {
  #stub(){if(this.env.BRC_SONA_RPC_ENABLED!=='true'||!this.env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(this.env.QUO_INBOX_ID??''))throw Error('Sona availability unavailable');return this.env.SONA_AVAILABILITY.getByName(this.env.QUO_INBOX_ID)}
  recordStatus(event){return this.#stub().recordStatus(event)}
  // Deliberately no override RPC until authoritative booking and owner confirmation wiring is reviewed.
  inspect(){return this.#stub().inspect()}
}

// Separate least-privilege service entrypoint. It cannot update availability or bookings.
export class PublicSonaStatus extends WorkerEntrypoint {
  publicStatus(receipt){
    if(this.env.BRC_SONA_PUBLIC_STATUS_ENABLED!=='true'||!this.env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(this.env.QUO_INBOX_ID??''))return {status:'offline'};
    return this.env.SONA_AVAILABILITY.getByName(this.env.QUO_INBOX_ID).publicStatus(receipt);
  }
}
