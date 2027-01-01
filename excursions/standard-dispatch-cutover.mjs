import {overlaps} from './domain.mjs';
// The source must be a complete authoritative booking snapshot obtained while
// legacy mutations are fenced. No production KV records or PII are copied here.
const statuses=new Set(['REQUESTED','ACCEPTED','ENROUTE','ARRIVED','PICKED_UP','COMPLETED','CANCELLED','DECLINED']);
const active=new Set(['ENROUTE','ARRIVED','PICKED_UP']),closed=new Set(['COMPLETED','CANCELLED','DECLINED']);
const status=b=>String(b?.status||'').toUpperCase();
const validId=id=>typeof id==='string'&&id.trim()===id&&id.length>0&&id.length<=200;
const validWindow=(w,now)=>w&&[w.startMs,w.endMs,w.bufferMs].every(Number.isSafeInteger)&&w.startMs>=0&&w.endMs>Math.max(now,w.startMs)&&w.bufferMs>=0&&w.bufferMs<w.endMs-w.startMs;
export async function planStandardDispatchCutover({snapshot,complete,mutationsFenced,resolveWindow,now=Date.now()}={}){
 if(complete!==true||mutationsFenced!==true||!Array.isArray(snapshot)||typeof resolveWindow!=='function'||!Number.isSafeInteger(now))return {ready:false,reason:'authoritative snapshot and mutation fence required',commands:[]};
 const seen=new Set(),commands=[];
 for(const b of snapshot){
  const state=status(b);
  if(!validId(b?.id)||seen.has(b.id)||!statuses.has(state))return {ready:false,reason:'invalid or duplicate booking',commands:[]};
  seen.add(b.id);if(active.has(state))return {ready:false,reason:'active standard ride must finish before cutover',commands:[]};
  if(state!=='ACCEPTED')continue;
  let w;try{w=await resolveWindow(b)}catch{return {ready:false,reason:'verified standard route window required',commands:[]}}
  if(!validWindow(w,now)||commands.some(c=>overlaps(c.input,w)))return {ready:false,reason:'invalid or conflicting standard reservation window',commands:[]};
  commands.push({id:b.id,action:'standard_reserve',expectedRevision:0,commandId:'legacy-cutover:'+b.id,input:{startMs:w.startMs,endMs:w.endMs,bufferMs:w.bufferMs}});
 }
 return {ready:true,commands};
}
// Maps existing standard ride statuses to canonical slot operations. This is
// dispatch-only: the existing standard fare and legacy payment behavior stay unchanged.
// Only trusted server-side current/next records and server-computed routing enter this seam.
export function standardDispatchTransition({before,after,window,revision,commandId,now=Date.now()}={}){
 const a=status(before),b=status(after);
 if(!validId(after?.id)||before?.id!==after.id||!statuses.has(a)||!statuses.has(b)||!Number.isSafeInteger(revision)||revision<0||!validId(commandId))throw Error('Invalid standard transition');
 const command=(action,input={})=>({id:after.id,action,expectedRevision:revision,commandId,input});
 if(closed.has(a)){if(a===b)return null;if(b==='ACCEPTED'&&validWindow(window,now))return command('standard_reopen',{startMs:window.startMs,endMs:window.endMs,bufferMs:window.bufferMs});throw Error('Closed standard booking requires verified reopening schedule')}
 if(a==='REQUESTED'){
  if(b==='REQUESTED'||closed.has(b))return null;
  if(b!=='ACCEPTED'||!validWindow(window,now))throw Error('Standard acceptance requires verified schedule');
  return command('standard_reserve',{startMs:window.startMs,endMs:window.endMs,bufferMs:window.bufferMs});
 }
 if(a==='ACCEPTED'){
  if(b==='ACCEPTED'){if(!window)return null;if(!validWindow(window,now))throw Error('Invalid revised schedule');return command('standard_reschedule',{startMs:window.startMs,endMs:window.endMs,bufferMs:window.bufferMs})}
  if(active.has(b))return command('standard_start');
  if(b==='COMPLETED')return command('standard_close');
  if(closed.has(b))return command('standard_cancel');
 }
 if(active.has(a)){
  if(b==='ACCEPTED')return command('standard_correct_confirmed');
  if(active.has(b)){
   if(!window)return null;
   if(a!==b||!validWindow(window,now))throw Error('Invalid active amendment window');
   return command('standard_extend_active',{endMs:window.endMs});
  }
  if(b==='COMPLETED')return command('standard_finish');
  if(closed.has(b))return command('standard_abort');
 }
 throw Error('Unsupported standard dispatch transition');
}
