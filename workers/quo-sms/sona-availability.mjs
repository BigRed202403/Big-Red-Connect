// Staging-only Sona availability adapter. No route, timer, or secret is registered here.
const DAYS=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const TZ='America/Chicago';
const fmt=new Intl.DateTimeFormat('en-US',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function local(ms){
  const p=Object.fromEntries(fmt.formatToParts(ms).map(x=>[x.type,x.value]));
  const day=Date.UTC(+p.year,+p.month-1,+p.day);
  return {day,minute:+p.hour*60+ +p.minute};
}
const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+String(m%60).padStart(2,'0');
const name=day=>DAYS[new Date(day).getUTCDay()];
function ms(v){return typeof v==='number'&&Number.isFinite(v)?v:NaN}
function cutoff(start,mode){
  const l=local(start), boundary=mode==='driving'?240:1380;
  if(mode!=='driving'&&mode!=='non-driving')return NaN;
  let d=l.day;
  if(mode==='driving'&&l.minute>=boundary)d+=86400000;
  if(mode==='non-driving'&&l.minute>=boundary)return NaN;
  // 04:00 and 23:00 are unambiguous Chicago local times even on DST transitions.
  const wall=d+boundary*60000;
  let guess=wall;
  for(let j=0;j<3;j++){const x=local(guess);guess+=wall-(x.day+x.minute*60000);}
  return guess;
}
// 08:00 America/Chicago is unambiguous across both DST transitions.
export function morningWindow(now=Date.now()){
 if(!Number.isSafeInteger(now))return null;
 const {day}=local(now),wall=day+480*60000;
 let at=wall;
 for(let j=0;j<3;j++){const x=local(at);at+=wall-(x.day+x.minute*60000);}
 return now>=at&&now<at+3600000?at:null;
}
function closed(){return Object.fromEntries(DAYS.map(d=>[d,null]))}
const effective=(start,end,now)=>Number.isFinite(start)&&Number.isFinite(end)&&start<=now&&now<end&&end-start<=26*3600000;
export function planAvailability({status,mode,shiftStartedAt,reservationOverride,eventAt=0,overrideAt=0,now=Date.now()}={}){
  if(!Number.isFinite(now))throw Error('Invalid reconciliation time');
  let start=ms(shiftStartedAt),end=Number.isFinite(start)?cutoff(start,mode):NaN,reason='off-duty';
  const shiftActive=['online','away'].includes(status)&&effective(start,end,now);
  const shiftExpiresAt=shiftActive?end:null;
  if(shiftActive&&status==='online')reason='on-duty';
  else if(shiftActive&&status==='away'){
    // Public limited status remains active, but Quo must use off-duty intake.
    return {reason:'limited-availability',expiresAt:null,shiftExpiresAt,businessHours:{enabled:true,timezone:TZ,schedule:closed()}};
  }else {start=NaN;end=NaN;}
  // Require an explicitly approved, confirmed reservation contact window.
  // A booking alone never opens general intake.
  // Only Online can open global intake, even for an approved reservation window.
  // Away/Offline still support existing reservations through the off-duty Sona job.
  const o=reservationOverride;
  if(status==='online'&&o?.confirmed===true&&o?.ownerApproved===true&&effective(ms(o.startsAt),ms(o.endsAt),now)){
    if(reason==='on-duty'){start=Math.min(start,o.startsAt);end=Math.max(end,o.endsAt)}
    else {start=o.startsAt;end=o.endsAt;}
    reason='reservation-override';
  }
  const schedule=closed();
  if(!effective(start,end,now))return {reason:'off-duty',expiresAt:null,shiftExpiresAt,businessHours:{enabled:true,timezone:TZ,schedule}};
  const today=local(now),a=local(start),b=local(end);
  // Anchor the verified overnight schedule to the approved absolute window.
  // Keep yesterday's elapsed portion until the <=26h window ends; it cannot
  // recur before the cutoff cleanup. This avoids changing the verified plan
  // solely because the clock passed midnight.
  const scheduleDay=a.day===today.day-86400000&&b.day===today.day?a.day:today.day;
  // Do not expose weekdays outside this approved window or after its expiration.
  // Midnight boundary is conservatively closed for the final minute until Quo overnight semantics are live-tested.
  const first=a.day===scheduleDay?a.minute:0;
  if(b.day===scheduleDay){
    if(first<b.minute)schedule[name(scheduleDay)]={start:hhmm(first),end:hhmm(b.minute)};
  }else if(b.day===scheduleDay+86400000){
    if(first<1439)schedule[name(scheduleDay)]={start:hhmm(first),end:'2359'};
    if(b.minute>0)schedule[name(b.day)]={start:'0000',end:hhmm(b.minute)};
  }else return {reason:'off-duty',expiresAt:null,shiftExpiresAt,businessHours:{enabled:true,timezone:TZ,schedule}};
  return {reason,expiresAt:end,shiftExpiresAt,businessHours:{enabled:true,timezone:TZ,schedule}};
}
const sameHours=(a,b)=>a?.enabled===b.enabled&&a?.timezone===b.timezone&&a?.schedule&&DAYS.every(d=>{
  if(!Object.hasOwn(a.schedule,d))return false;
  const x=a.schedule[d]??null,y=b.schedule[d];
  return x===null?y===null:y!==null&&x.start===y.start&&x.end===y.end;
});
// Caller must be an authenticated owner-controlled server path. Reconcile serially.
// Explicit live enable + confirmed expiry cleanup are both required before any network request.
export async function syncAvailability({plan,inboxId,apiKey,fetcher,enabled=false,expiryCleanupReady=false}={}){
  if(!plan?.businessHours)throw Error('Availability plan required');
  if(!enabled||!expiryCleanupReady)return {status:'dry-run',plan};
  if(!/^PN[A-Za-z0-9_-]+$/.test(inboxId??'')||typeof apiKey!=='string'||!apiKey||typeof fetcher!=='function')throw Error('Quo server configuration unavailable');
  if(plan.expiresAt!==null&&(!Number.isFinite(plan.expiresAt)||plan.expiresAt<=Date.now()))throw Error('Availability plan expired');
  const url='https://api.quo.com/phone-numbers/'+inboxId;
  const headers={Authorization:apiKey,'Quo-Api-Version':'2026-03-30','Content-Type':'application/json'};
  const request=async (method,body)=>{
    let r;
    try{r=await fetcher(url+(method==='GET'?'?include=businessHours':''),{method,headers,redirect:'manual',...(body?{body:JSON.stringify(body)}:{})})}catch{throw Error('Quo availability request failed')}
    if(!r.ok)throw Error('Quo availability HTTP '+r.status);
    let data;try{data=(await r.json()).data}catch{throw Error('Invalid Quo availability response')}
    if(data?.id!==inboxId||!data.businessHours)throw Error('Unexpected Quo inbox response');
    return data.businessHours;
  };
  const current=await request('GET');
  if(sameHours(current,plan.businessHours))return {status:'unchanged',expiresAt:plan.expiresAt};
  if(plan.expiresAt!==null&&plan.expiresAt<=Date.now())throw Error('Availability plan expired');
  const updated=await request('PATCH',{businessHours:plan.businessHours});
  if(!sameHours(updated,plan.businessHours))throw Error('Quo availability verification failed');
  return {status:'updated',expiresAt:plan.expiresAt};
}
