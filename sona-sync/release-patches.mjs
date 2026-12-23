// Pure, narrow transformations of freshly downloaded deployed modules.
// Never use repository snapshots as full deployed Worker replacements.
import {patchStatusWorker} from './public-status-projection.mjs';
function once(source,before,after){if(source.split(before).length!==2)throw Error('Release anchor mismatch');return source.replace(before,()=>after)}
export function patchGateway(source){
 const auth="    if (identity?.email?.toLowerCase() !== owner) return new Response('Unauthorized', { status: 403 });";
 source=once(source,auth,auth+`
    const preflight=await handleSonaPreflight({request,identity,env});
    if(preflight)return preflight;
    const sonaReservationResponse=await handleSonaReservation({request,identity,env});
    if(sonaReservationResponse)return sonaReservationResponse;
    if(url.pathname==='/secure-admin/sona-availability'&&env.BRC_SONA_SYNC_ENABLED==='true'&&request.method==='GET'&&!identity.service_token_id&&!identity.service_token_name&&identity.service_token_status!==true){
      try{return Response.json(await env.SONA_AVAILABILITY_RPC.inspect(),{headers:{'Cache-Control':'no-store, private'}})}catch{return Response.json({status:'unavailable'},{status:503,headers:{'Cache-Control':'no-store, private'}})}
    }`);
 source=once(source,'      return new Response(commandCenterReadableHTML,',`      const sonaHTML=env.BRC_SONA_SYNC_ENABLED==='true'&&!identity.service_token_id&&!identity.service_token_name&&identity.service_token_status!==true?enhanceSonaCommandCenter(commandCenterReadableHTML,{reservations:env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED==='true'}):commandCenterReadableHTML;
      return new Response(sonaHTML,`);
 source=once(source,'      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });',`      const sonaReceipt=await attachSonaStatusReceipt({request,upstream,responseHeaders,identity,env});
      if(sonaReceipt)return sonaReceipt;
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });`);
 return "import {handleSonaPreflight} from './quo-preflight.mjs';\nimport {handleSonaReservation} from './owner-reservation-hook.mjs';\nimport {attachSonaStatusReceipt} from './owner-status-hook.mjs';\nimport {enhanceSonaCommandCenter} from './command-center-availability.mjs';\n"+source;
}
export function patchBooking(source){
 source=once(source,' readStandardSettlement(actor,id){',` listSonaReservationWindows(){if(!standardReady(this.bindings))throw Error('Reservation lookup disabled');return listSonaReservationWindows(this.impl.sql)}
 readSonaReservationWindow(id){if(!standardReady(this.bindings))return null;return readSonaReservationWindow(this.impl.sql,id)}
 readStandardSettlement(actor,id){`);
 for(const a of ['const standardReady=','import {DRIVER_LOCK_KEY}','export class PrivateDispatchReads extends WorkerEntrypoint'])if(source.split(a).length!==2)throw Error('Booking release anchor mismatch');
 return "import {readSonaReservationWindow,listSonaReservationWindows} from './sona-reservation-window.mjs';\n"+source+`
export class PrivateSonaReservationLookup extends WorkerEntrypoint {
 listWindows(){if(!standardReady(this.env))throw Error('Reservation lookup disabled');return this.env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).listSonaReservationWindows()}
 readWindow(id){if(!standardReady(this.env))return null;return this.env.RESERVATION_LOCK.getByName(DRIVER_LOCK_KEY).readSonaReservationWindow(id)}
}
`;
}
export function patchSms(source){
 if(source.split('export default').length!==2||/PrivateSonaAvailability|PublicSonaStatus|SonaAvailabilityState/.test(source))throw Error('SMS release anchor mismatch');
 return source+"\nexport {PrivateSonaAvailability,SonaAvailabilityState,PublicSonaStatus} from './availability-runtime.mjs';\n";
}
export const patchStatus=patchStatusWorker;

// Actual protected page is served by the booking Worker, not the broader gateway route.
// Reuse its existing private gateway service so no additional text/secret variable is needed.
export function patchPrivateRoutingEntrypoint(source){
 const anchor=" status(){return {configured:privateRoutingConfigured(this.env)};}";
 return once(source,anchor,anchor+"\n sonaUiFlags(){return {enabled:this.env.BRC_SONA_SYNC_ENABLED==='true',reservations:this.env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED==='true'}}");
}
export function patchDriverPageRelease(source){
 const anchor="   const h=new Headers(res.headers);";
 return "import {enhanceSonaCommandCenter} from './command-center-availability.mjs';\n"+once(source,anchor,`   if(u.pathname==='/secure-admin/command-center'){
    try{const flags=await env.PRIVATE_ROUTING.sonaUiFlags();if(flags?.enabled===true)next=enhanceSonaCommandCenter(next,{reservations:flags.reservations===true})}catch{/* Preserve existing owner page if optional Sona enhancement unavailable. */}
   }
`+anchor);
}
