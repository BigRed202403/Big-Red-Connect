import {WorkerEntrypoint} from 'cloudflare:workers';
import {createPrivateDispatchReadHost} from './private-dispatch-read.mjs';
export class PrivateDispatchReads extends WorkerEntrypoint {
 fetch(req){return createPrivateDispatchReadHost({isReady:()=>true,list:async()=>[],read:async()=>null,slots:async()=>[],excursions:async()=>({bookings:[]}),lookup:async q=>({status:'ok',fixtureName:q.name}),venueStatus:async q=>({status:'ok',fixtureVenue:q.query})})(req,{})}
}
export default {fetch(){return new Response('not found',{status:404})}};
