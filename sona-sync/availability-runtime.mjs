import {readQuoPreflight} from './quo-preflight.mjs';
import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {AvailabilityCoordinator} from './availability-coordinator.mjs';
import {syncAvailability} from './sona-availability.mjs';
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
    this.coordinator=new AvailabilityCoordinator({storage:ctx.storage,verifyReservation:id=>{if(env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true'||!env.SONA_RESERVATION_LOOKUP)throw Error('Reservation lookup unavailable');return env.SONA_RESERVATION_LOOKUP.readWindow(id)},sync:plan=>syncAvailability({
      plan,inboxId:env.QUO_INBOX_ID,apiKey:env.QUO_API_KEY,fetcher:quoFetch,
      enabled:env.BRC_SONA_LIVE_ENABLED==='true',expiryCleanupReady:env.BRC_SONA_EXPIRY_READY==='true'
    })});
  }
  recordStatus(event){return this.coordinator.recordStatus(event)}
  approveReservation(id){return this.coordinator.approveReservation(id)}
  alarm(){return this.coordinator.alarm()}
  inspect(){return this.coordinator.inspect()}
  publicStatus(receipt){return this.coordinator.publicStatus(receipt)}
}
export class PrivateSonaAvailability extends WorkerEntrypoint {
  #stub(){if(this.env.BRC_SONA_RPC_ENABLED!=='true'||!this.env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(this.env.QUO_INBOX_ID??''))throw Error('Sona availability unavailable');return this.env.SONA_AVAILABILITY.getByName(this.env.QUO_INBOX_ID)}
  preflight(){return readQuoPreflight({enabled:this.env.BRC_SONA_PREFLIGHT_ENABLED==='true',inboxId:this.env.QUO_INBOX_ID,apiKey:this.env.QUO_API_KEY,fetcher:quoFetch})}
  recordStatus(event){return this.#stub().recordStatus(event)}
  listReservations(){if(this.env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true'||this.env.BRC_SONA_RPC_ENABLED!=='true'||!this.env.SONA_RESERVATION_LOOKUP)throw Error('Reservation lookup disabled');return this.env.SONA_RESERVATION_LOOKUP.listWindows()}
  approveReservation(id){if(this.env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED!=='true')throw Error('Reservation override disabled');return this.#stub().approveReservation(id)}
  inspect(){return this.#stub().inspect()}
}

// Separate least-privilege service entrypoint. It cannot update availability or bookings.
export class PublicSonaStatus extends WorkerEntrypoint {
  publicStatus(receipt){
    if(this.env.BRC_SONA_PUBLIC_STATUS_ENABLED!=='true'||!this.env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(this.env.QUO_INBOX_ID??''))return {status:'offline'};
    return this.env.SONA_AVAILABILITY.getByName(this.env.QUO_INBOX_ID).publicStatus(receipt);
  }
}
