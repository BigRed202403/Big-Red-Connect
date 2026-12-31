// Dedicated logical object in the existing inbox Durable Object namespace.
// No raw message body or customer phone is persisted by this queue.
export const RETURNING_QUEUE_KEY='brc-returning-queue-v1';
export const RETURNING_GRACE_MS=30000;
const MAX=64,MAX_AGE=300000;
const valid=x=>x&&/^AC[A-Za-z0-9_-]{1,126}$/.test(x.id)&&/^[a-f0-9]{64}$/.test(x.digest)&&/^[a-f0-9]{64}$/.test(x.recipient)&&/^on-\d{1,16}$/.test(x.epoch)&&Number.isSafeInteger(x.eventAt)&&Number.isSafeInteger(x.dueAt)&&/^\+1[2-9]\d{9}$/.test(x.businessPhone)&&(x.riderId===null||/^rider-[A-Za-z0-9_-]{1,122}$/.test(x.riderId));
export class ReturningQueue{
 #tail=Promise.resolve();
 constructor(storage,now=Date.now){this.storage=storage;this.now=now}
 #serial(fn){const p=this.#tail.then(fn,fn);this.#tail=p.catch(()=>{});return p}
 async #read(){const a=await this.storage.get(RETURNING_QUEUE_KEY);if(a===undefined)return [];if(!Array.isArray(a)||a.length>MAX||!a.every(valid))throw Error('Queue unavailable');return a}
 async #save(a){
  // Arm before committing queue state; interrupted enqueue fails closed.
  if(await this.storage.get(RETURNING_QUEUE_KEY)===undefined)await this.storage.put(RETURNING_QUEUE_KEY,[]);
  if(a.length)await this.storage.setAlarm(Math.max(this.now()+1,Math.min(...a.map(x=>x.dueAt))));
  await this.storage.put(RETURNING_QUEUE_KEY,a);
  if(!a.length)await this.storage.deleteAlarm();
 }
 enqueue(input){return this.#serial(async()=>{
  const now=this.now();
  const {id,eventAt,businessPhone,riderId,epoch,recipient,digest}=input??{};
  const x={id,eventAt,businessPhone,riderId,epoch,recipient,digest,dueAt:now+RETURNING_GRACE_MS};
  if(!valid(x)||x.eventAt>now+30000||x.eventAt<now-MAX_AGE+RETURNING_GRACE_MS)return 'excluded';
  const a=(await this.#read()).filter(y=>y.eventAt>=now-MAX_AGE);
  if(a.some(y=>y.id===x.id||y.recipient===x.recipient))return 'duplicate';
  if(!/^[a-f0-9]{64}$/.test(x.recipient)||a.length>=MAX)return 'unavailable';
  await this.#save([...a,x]);return 'queued';
 })}
 inspect(){return this.#serial(async()=>{
  const pending=(await this.#read()).length,alarm=await this.storage.getAlarm();
  if(alarm!==null&&!Number.isSafeInteger(alarm))throw Error('Alarm unavailable');
  return {pending,alarmScheduled:alarm!==null};
 })}
 drain(){return this.#serial(async()=>{
  const removed=(await this.#read()).length;
  await this.#save([]);
  const alarm=await this.storage.getAlarm();
  return {removed,pending:(await this.#read()).length,alarmScheduled:alarm!==null};
 })}
 // Dequeue permanently before outbound I/O. Crash or uncertain send never retries.
 takeDue(){return this.#serial(async()=>{
  const now=this.now(),a=await this.#read();
  const ready=a.filter(x=>x.dueAt<=now&&x.eventAt>=now-MAX_AGE);
  await this.#save(a.filter(x=>x.dueAt>now&&x.eventAt>=now-MAX_AGE));
  return ready;
 })}
}
