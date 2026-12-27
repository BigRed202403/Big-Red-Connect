import {WorkerEntrypoint} from 'cloudflare:workers';
import {computePrivateRoute,privateRoutingConfigured} from './private-routing-service.mjs';
// Named RPC only. Never forward requests from the public default handler.
export class PrivateRouting extends WorkerEntrypoint {
 status(){return {configured:privateRoutingConfigured(this.env)};}
 sonaUiFlags(){return {enabled:this.env.BRC_SONA_SYNC_ENABLED==='true',reservations:this.env.BRC_SONA_RESERVATION_OVERRIDE_ENABLED==='true'}}
 computeRoute(kind,input){return computePrivateRoute(this.env,kind,input);}
 async smsFallbackEnabled(){return this.env.BRC_SONA_SYNC_ENABLED==='true'&&await this.env.SONA_AVAILABILITY_RPC.smsFallbackEnabled()===true}
 async handleOrdinarySms(event){if(!await this.smsFallbackEnabled())return 'disabled';return this.env.SONA_AVAILABILITY_RPC.handleOrdinarySms(event)}

}
