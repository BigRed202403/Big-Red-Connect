import {WorkerEntrypoint} from 'cloudflare:workers';
import {privateBookingPushConfigured,sendPrivateBookingPush,checkPrivateBookingPush} from './private-booking-push-service.mjs';
// Named RPC only; never attached to the existing public fetch handler.
export class PrivateBookingPush extends WorkerEntrypoint{
 status(){return {configured:privateBookingPushConfigured(this.env)}}
 checkOwner(){return checkPrivateBookingPush(this.env)}
 send(input){return sendPrivateBookingPush(this.env,input)}
}
