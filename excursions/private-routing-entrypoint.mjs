import {WorkerEntrypoint} from 'cloudflare:workers';
import {computePrivateRoute,privateRoutingConfigured} from './private-routing-service.mjs';
// Named RPC only. Never forward requests from the public default handler.
export class PrivateRouting extends WorkerEntrypoint {
 status(){return {configured:privateRoutingConfigured(this.env)};}
 computeRoute(kind,input){return computePrivateRoute(this.env,kind,input);}
}
