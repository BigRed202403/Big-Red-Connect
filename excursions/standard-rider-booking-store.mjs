import {standardDispatchTransition} from './standard-dispatch-cutover.mjs';
// Private durable storage, in the SAME coordinator object/transaction as dispatch slots.
// The public host never receives a storage handle. This table is not projected to KV.
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const ownerId=v=>typeof v==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const operator=v=>['owner','admin','driver'].includes(v?.role)&&typeof v.id==='string'&&v.id.trim()===v.id&&v.id.length>0&&v.id.length<=200&&!/[\u0000-\u001f\u007f]/.test(v.id);
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const states=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const allowed={REQUESTED:['ACCEPTED','CANCELLED','DECLINED'],ACCEPTED:['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED'],ENROUTE:['ARRIVED','PICKED_UP','COMPLETED','CANCELLED'],ARRIVED:['PICKED_UP','COMPLETED','CANCELLED'],PICKED_UP:['COMPLETED'],COMPLETED:[],CANCELLED:[],DECLINED:[]};
export class StandardRiderBookingStore{
 constructor({storage,commitDispatch}){
  if(!storage?.sql||typeof storage.transactionSync!=='function'||typeof commitDispatch!=='function')throw Error('Private dispatch transaction required');
  this.storage=storage;this.sql=storage.sql;this.commitDispatch=commitDispatch;
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_rider_records (id TEXT PRIMARY KEY, rider_id TEXT NOT NULL, request_key TEXT NOT NULL, draft_hash TEXT NOT NULL, revision INTEGER NOT NULL, record TEXT NOT NULL, UNIQUE(rider_id,request_key))');
  this.sql.exec('CREATE INDEX IF NOT EXISTS standard_rider_owner_idx ON standard_rider_records(rider_id)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS standard_rider_commands (command_id TEXT PRIMARY KEY, payload TEXT NOT NULL, result TEXT NOT NULL)');
 }
 isManaged(bookingId){return !!this.sql.exec('SELECT id FROM standard_rider_records WHERE id=?',bookingId).toArray()[0]}
 #row(bookingId){return this.sql.exec('SELECT * FROM standard_rider_records WHERE id=?',bookingId).toArray()[0]}
 #requestRow(owner,key){return this.sql.exec('SELECT * FROM standard_rider_records WHERE rider_id=? AND request_key=?',owner,key).toArray()[0]}
 findRequest(owner,key,draftHash){
  if(!ownerId(owner)||!id(key)||!hash(draftHash))throw Error('Invalid request');
  const row=this.#requestRow(owner,key);
  return !row?null:row.draft_hash===draftHash?{status:'requested',id:row.id}:{status:'conflict'};
 }
 // Only a trusted server-side quote/verified canonical profile may construct booking.
 createOwned(owner,key,draftHash,booking){
  if(!ownerId(owner)||!id(key)||!hash(draftHash)||!id(booking?.id)||booking?.rider?.riderId!==owner||booking.status!=='REQUESTED'||booking.type!=='RESERVATION')throw Error('Invalid verified booking');
  return this.storage.transactionSync(()=>{
   const existing=this.findRequest(owner,key,draftHash);if(existing)return existing;
   if(this.isManaged(booking.id)||this.sql.exec('SELECT id FROM booking_state WHERE id=?',booking.id).toArray().length)return {status:'conflict'};
   this.sql.exec('INSERT INTO standard_rider_records VALUES (?,?,?,?,?,?)',booking.id,owner,key,draftHash,1,JSON.stringify(booking));
   return {status:'requested',id:booking.id};
  });
 }
 readOwned(owner,bookingId){
  if(!ownerId(owner)||!id(bookingId))return null;
  const row=this.#row(bookingId);return row?.rider_id===owner?JSON.parse(row.record):null;
 }
 listOwned(owner){
  if(!ownerId(owner))throw Error('Invalid owner');
  return this.sql.exec('SELECT record FROM standard_rider_records WHERE rider_id=? ORDER BY json_extract(record,\'$.createdAt\') DESC,id DESC LIMIT 200',owner).toArray().map(r=>JSON.parse(r.record));
 }
 // For a trusted driver gateway only. Existing UI can retain its legacy record shape.
 listDriver(actor){
  if(!operator(actor))return null;
  return this.sql.exec("SELECT revision,record FROM standard_rider_records ORDER BY CASE WHEN json_extract(record,'$.status') IN ('COMPLETED','CANCELLED','DECLINED') THEN 1 ELSE 0 END,json_extract(record,'$.updatedAt') DESC,id DESC LIMIT 200").toArray().map(r=>({revision:r.revision,booking:JSON.parse(r.record)}));
 }
 readDriver(actor,bookingId){
  if(!operator(actor)||!id(bookingId))return null;
  const row=this.#row(bookingId);return row?{revision:row.revision,booking:JSON.parse(row.record)}:null;
 }
 #transition(row,nextStatus,{commandId,window,now,fareCents,paymentMethod}){
  const before=JSON.parse(row.record);
  if(!states.has(nextStatus)||!allowed[before.status]?.includes(nextStatus))return {status:'conflict'};
  const lockRevision=this.sql.exec('SELECT revision FROM booking_state WHERE id=?',row.id).toArray()[0]?.revision||0;
  const after={...before,status:nextStatus,updatedAt:new Date(now).toISOString()};
  let command;
  try{command=standardDispatchTransition({before,after,window,revision:lockRevision,commandId,now})}catch{return {status:'conflict'}}
  if(command?.action==='standard_reserve'&&fareCents!==undefined){
   if(!whole(fareCents)||!['square','cash','cash_app','venmo'].includes(paymentMethod))return {status:'conflict'};
   command.input={...command.input,fareCents,paymentMethod};
  }else if(fareCents!==undefined||paymentMethod!==undefined)return {status:'conflict'};
  if(command){const result=this.commitDispatch(command,now);if(result?.ok!==true)return {status:'conflict'};}
  const revision=row.revision+1;
  this.sql.exec('UPDATE standard_rider_records SET revision=?,record=? WHERE id=?',revision,JSON.stringify(after),row.id);
  return {status:'updated',revision};
 }
 transitionDriver(actor,{id:bookingId,expectedRevision,commandId,status,window,fareCents,paymentMethod}={},now=Date.now()){
  if(!operator(actor)||!id(bookingId)||!id(commandId)||commandId.length>150||!whole(expectedRevision)||!whole(now))return {status:'conflict'};
  const payload=JSON.stringify({actor:actor.id,bookingId,expectedRevision,status,fareCents,paymentMethod});
  return this.storage.transactionSync(()=>{
   const old=this.sql.exec('SELECT * FROM standard_rider_commands WHERE command_id=?',commandId).toArray()[0];
   if(old)return old.payload===payload?JSON.parse(old.result):{status:'conflict'};
   const row=this.#row(bookingId);if(!row)return {status:'not_found'};
   if(row.revision!==expectedRevision)return {status:'conflict'};
   const result=this.#transition(row,status,{commandId:'standard-driver:'+commandId,window,now,fareCents,paymentMethod});
   if(result.status==='updated')this.sql.exec('INSERT INTO standard_rider_commands VALUES (?,?,?)',commandId,payload,JSON.stringify(result));
   return result;
  });
 }
 cancelOwned(owner,bookingId,now=Date.now()){
  if(!ownerId(owner)||!id(bookingId)||!whole(now))return {status:'not_found'};
  return this.storage.transactionSync(()=>{
   const row=this.#row(bookingId);
   if(!row||row.rider_id!==owner)return {status:'not_found'};
   const before=JSON.parse(row.record);
   if(before.status==='CANCELLED')return {status:'cancelled'};
   if(!['REQUESTED','ACCEPTED','ENROUTE','ARRIVED'].includes(before.status))return {status:'conflict'};
   // Unique stable command key within the trusted internal dispatch namespace.
   const result=this.#transition(row,'CANCELLED',{commandId:'rider-cancel:'+bookingId,now});
   return result.status==='updated'?{status:'cancelled'}:{status:'conflict'};
  });
 }
}
