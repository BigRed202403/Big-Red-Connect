// Private, revisioned venue registry. Reuses coordinator storage and a domain-separated
// encryption key. No recipient contact, provider identifier or keyword in public output.
import {normalizeRiderPhone} from './verified-phone-login.mjs';
import {venueEmailHash} from './venue-billing.mjs';
import {venueProviderEnabled,venueOwnerEnabled,venuePreflightEnabled} from './venue-owner-host.mjs';
const keyName='venue-manager:v1:state',auditPrefix='venue-manager:v1:audit:';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(v);
const nonempty=(v,n)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v);
const fail=()=>{throw Error('Venue configuration requires review')};
const owner=a=>a?.role==='owner'&&nonempty(a.id,200);
const canonicalKeyword=v=>typeof v==='string'?v.trim().replace(/\s+/g,' ').toUpperCase():'';
const validKeyword=v=>/^[A-Z][A-Z0-9 ]{2,39}$/.test(v)&&v!=='RED'&&!v.startsWith('RED ')&&!/\b(?:VERIFY|VERIFICATION|CODE)\b/.test(v);
const collision=(a,b)=>a===b||a.startsWith(b+' ')||b.startsWith(a+' ');
const methods={card:true,square_gift_card:false,bank_account:false,buy_now_pay_later:false,cash_app_pay:true};
const b64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)};
const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const customer=v=>nonempty(v,200)&&/^[A-Za-z0-9_-]+$/.test(v);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const fields=['id','name','keyword','representatives','customerId','billingEmail','fareApprovalThresholdCents','requestersConfirmed','termsConfirmed'];
export const venueManagerPath='/secure-admin/standard-bookings/venue-accounts';
export const venueManagerEnabled=e=>venuePreflightEnabled(e)||venueOwnerEnabled(e);
function legacy(env){
 try{
  const accounts=JSON.parse(env.EXCURSION_VENUE_ACCOUNTS??'{}'),intake=JSON.parse(env.BRC_VENUE_INTAKE_CONFIG??'[]');
  if(!accounts||Array.isArray(accounts)||typeof accounts!=='object'||!Array.isArray(intake))return fail();
  // Existing production static records are never overwritten by manager drafts.
  return {accounts,intake};
 }catch{return fail()}
}
function proposed(input,prior,env){
 if(!exact(input,fields)||!id(input.id)||!nonempty(input.name,100)||typeof input.keyword!=='string'||!Array.isArray(input.representatives)||input.representatives.length>50||typeof input.requestersConfirmed!=='boolean'||typeof input.termsConfirmed!=='boolean')return fail();
 const k=canonicalKeyword(input.keyword);if(k&&!validKeyword(k))return fail();
 const reps=input.representatives.map(r=>{if(!exact(r,['name','phone'])||!nonempty(r.name,100)||normalizeRiderPhone(r.phone)!==r.phone||r.phone===env.QUO_BUSINESS_PHONE)return fail();return {name:r.name,phone:r.phone}});
 if(new Set(reps.map(r=>r.phone)).size!==reps.length||(!reps.length&&input.requestersConfirmed))return fail();
 const c=input.customerId;if(c!==''&&!customer(c))return fail();
 const email=input.billingEmail;if(typeof email!=='string'||(email!==''&&(!nonempty(email,254)||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email))))return fail();
 const threshold=input.fareApprovalThresholdCents;if(threshold!==null&&(!Number.isSafeInteger(threshold)||threshold<=0||threshold>10000000))return fail();
 // Immutable payer and approved billing terms once historical rides can exist.
 if(prior?.everActive&&(prior.customerId!==c||prior.termsConfirmed!==input.termsConfirmed))return fail();
 if(prior?.status==='active')return fail(); // Explicitly suspend before editing this account only.
 return {id:input.id,name:input.name,keyword:k,representatives:reps,customerId:c,billingEmail:email,fareApprovalThresholdCents:threshold,requestersConfirmed:input.requestersConfirmed,termsConfirmed:input.termsConfirmed,retiredKeywords:[...new Set([...(prior?.retiredKeywords??[]),...(prior?.everActive&&prior.keyword&&prior.keyword!==k?[prior.keyword]:[])])],pricingPolicy:'approved-standard',status:prior?.everActive?'suspended':'draft',everActive:prior?.everActive===true,activatedAt:prior?.activatedAt??null,verifiedAt:null,revision:(prior?.revision??0)+1};
}
function validateSet(accounts,env){
 const l=legacy(env),all=Object.values(accounts);if(all.length>20)return fail();
 const managedKeys=new Set(all.map(a=>a.id));
 const staticKeywords=l.intake.map(x=>({id:x.venueId,keyword:canonicalKeyword(x.keyword)}));
 for(const a of all){
  if(l.accounts[a.id]?.active===true||staticKeywords.some(x=>x.id===a.id))return fail();
  if(a.customerId&&Object.entries(l.accounts).some(([k,v])=>k!==a.id&&v?.customerId===a.customerId))return fail();
  const keys=[...new Set([a.keyword,...(a.retiredKeywords??[])].filter(Boolean))];
  if(keys.some((k,i)=>keys.some((l,j)=>i!==j&&collision(k,l))))return fail();
  if(keys.length>20||keys.some(k=>staticKeywords.some(x=>x.keyword&&collision(k,x.keyword))))return fail();
  if(all.some(b=>b!==a&&((a.customerId&&b.customerId===a.customerId)||(keys.some(k=>[b.keyword,...(b.retiredKeywords??[])].some(l=>l&&collision(k,l)))))))return fail();
 }
 if(new Set([...managedKeys,...Object.keys(l.accounts),...staticKeywords.map(x=>x.id)]).size>20)return fail();
 const config=[...l.intake,...all.filter(a=>a.keyword&&a.representatives.length).map(a=>({venueId:a.id,keyword:a.keyword,requesters:a.representatives.map(r=>r.phone)}))];
 if(enc.encode(JSON.stringify(config)).length>5120||enc.encode(JSON.stringify(accounts)).length>64000)return fail();
}
const readiness=a=>({keyword:validKeyword(a.keyword),representatives:a.representatives.length>0&&a.requestersConfirmed===true,customer:customer(a.customerId),billingEmail:!!a.billingEmail,terms:a.termsConfirmed===true,permissions:Number.isSafeInteger(a.verifiedAt)});
const approved=a=>Object.values(readiness(a)).every(Boolean);
function view(s,env){
 const records=Object.values(s.accounts),l=legacy(env);
 // Existing inactive account associations are available as a draft for owner editing,
 // without mutating storage or inventing contact/terms information.
 for(const [k,v] of Object.entries(l.accounts))if(id(k)&&!Object.hasOwn(s.accounts,k)&&v?.active===false&&customer(v.customerId)){
  records.push({id:k,name:k,keyword:'',representatives:[],customerId:v.customerId,billingEmail:'',fareApprovalThresholdCents:null,requestersConfirmed:false,termsConfirmed:false,pricingPolicy:'approved-standard',status:'draft',everActive:false,verifiedAt:null,revision:0});
 }
 return {status:'ok',globalActivationReady:venueProviderEnabled(env)&&!!env.EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY,accounts:records.map(a=>({...a,readiness:readiness(a)})),legacyActive:Object.keys(l.accounts).filter(k=>l.accounts[k]?.active===true)};
}
export async function createVenueAccountManager({storage,keySecret,env,verifyPermissions,now=Date.now}){
 if(!storage||typeof storage.transaction!=='function'||!(keySecret instanceof Uint8Array)||keySecret.length!==32||typeof verifyPermissions!=='function')return fail();
 const root=await crypto.subtle.importKey('raw',keySecret,'HKDF',false,['deriveKey']);
 const key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode('brc-private-venue-registry-v1'),info:enc.encode('venue-manager-record-encryption')},root,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 async function seal(value,label){const iv=crypto.getRandomValues(new Uint8Array(12)),data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(label)},key,enc.encode(JSON.stringify(value)));return {iv:b64(iv),data:b64(new Uint8Array(data))}}
 async function open(value,label){if(!value||typeof value.iv!=='string'||un64(value.iv).length!==12||typeof value.data!=='string')return fail();return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(value.iv),additionalData:enc.encode(label)},key,un64(value.data))))}
 async function read(tx=storage){const v=await tx.get(keyName);if(v===undefined)return {revision:0,accounts:Object.create(null)};const s=await open(v,keyName);if(!Number.isSafeInteger(s.revision)||s.revision<0||!s.accounts||Array.isArray(s.accounts))return fail();return s}
 async function change(actor,cmd,check){
  return storage.transaction(async tx=>{
   const s=await read(tx),p=Object.hasOwn(s.accounts,cmd.accountId)?s.accounts[cmd.accountId]:null;
   if((p?.revision??0)!==cmd.expectedRevision)return {status:'conflict'};
   let a;
   if(cmd.action==='save'){if(cmd.account.id!==cmd.accountId)return fail();a=proposed(cmd.account,p,env)}
   else {
    if(!p)return {status:'not_found'};
    a={...p,revision:p.revision+1};
    if(cmd.action==='verify'){
     if(check?.status!=='permissions_verified'||check.readVerified!==true||check.writeScopesVerified!==true||!Array.isArray(check.missingScopes)||check.missingScopes.length||check.customerId!==p.customerId)return {status:'verification_failed'};
     a.verifiedAt=now();
    }else if(cmd.action==='activate'){
     if(p.status==='active'||!venueProviderEnabled(env)||!env.EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY||!approved(p)||now()-p.verifiedAt>86400000||now()<p.verifiedAt||cmd.explicitActivation!==true)return {status:'activation_pending'};
     // Fresh verification immediately before activation. The saved revision must still match.
     if(check?.status!=='permissions_verified'||check.readVerified!==true||check.writeScopesVerified!==true||!Array.isArray(check.missingScopes)||check.missingScopes.length||check.customerId!==p.customerId)return {status:'verification_failed'};
     a.status='active';a.everActive=true;a.activatedAt=now();a.verifiedAt=now();
    }else if(cmd.action==='suspend'){if(!p.everActive||p.status!=='active')return {status:'conflict'};a.status='suspended'}
    else return fail();
   }
   const next={revision:s.revision+1,accounts:{...s.accounts,[a.id]:a}};validateSet(next.accounts,env);
   const label=auditPrefix+next.revision;
   // Immutable encrypted audit snapshots retain the prior and resulting versions.
   await tx.put(label,await seal({action:cmd.action,at:now(),actor:actor.id,before:p,after:a},label));
   await tx.put(keyName,await seal(next,keyName));return {status:'ok',account:{...a,readiness:readiness(a)}};
  });
 }
 return Object.freeze({
  async command(actor,cmd){
   if(!owner(actor)||!venueManagerEnabled(env))return {status:'unavailable'};
   try{
    if(cmd?.action==='list'&&exact(cmd,['action']))return view(await read(),env);
    if(!cmd||!id(cmd.accountId)||!Number.isSafeInteger(cmd.expectedRevision)||cmd.expectedRevision<0)return fail();
    const keys=['action','accountId','expectedRevision'];
    if(cmd.action==='save'){if(!exact(cmd,[...keys,'account']))return fail();return await change(actor,cmd)}
    if(!['verify','activate','suspend'].includes(cmd.action)||!exact(cmd,cmd.action==='activate'?[...keys,'explicitActivation']:keys))return fail();
    if(cmd.action==='suspend')return await change(actor,cmd);
    const s=await read(),a=Object.hasOwn(s.accounts,cmd.accountId)?s.accounts[cmd.accountId]:null;
    if(!a||a.revision!==cmd.expectedRevision||!customer(a.customerId))return {status:'conflict'};
    if(cmd.action==='activate'&&(!venueProviderEnabled(env)||!env.EXCURSION_VENUE_WEBHOOK_SIGNATURE_KEY||!approved(a)||cmd.explicitActivation!==true))return {status:'activation_pending'};
    let check;try{const recipientEmailHash=env.EXCURSION_VENUE_AUTO_EMAIL_ACCOUNT===a.id?await venueEmailHash(a.billingEmail):undefined;if(recipientEmailHash===null)return {status:'verification_failed'};check={...await verifyPermissions(a.customerId,{recipientEmailHash}),customerId:a.customerId}}catch{return {status:'verification_failed'}}
    return await change(actor,cmd,check);
   }catch{return {status:'review_required'}}
  },
  async classify(event){
   const text=canonicalKeyword(event?.text);if(!text||text==='RED'||text.startsWith('RED '))return {kind:'ordinary'};
   const matches=k=>k&&(text===k||text.startsWith(k+' ')||text.startsWith(k+':'));
   const s=await read(),a=Object.values(s.accounts).find(a=>[a.keyword,...(a.retiredKeywords??[])].some(matches));
   if(!a)return {kind:'ordinary'};
   if(!matches(a.keyword)||!venueProviderEnabled(env)||a.status!=='active'||!a.representatives.some(r=>r.phone===event.phone)||event.text.length>4096||!/^AC[A-Za-z0-9_-]{1,126}$/.test(event.id??'')||!Number.isSafeInteger(event.eventAt)||event.eventAt<=0)return {kind:'blocked'};
   return {kind:'inquiry',venueId:a.id,providerMessageId:event.id,eventAt:event.eventAt};
  },
  async billingEnv(){const s=await read(),l=legacy(env),a={...l.accounts};for(const v of Object.values(s.accounts))if(v.everActive){const autoEmailRecipientHash=v.status==='active'&&v.termsConfirmed&&env.EXCURSION_VENUE_AUTO_EMAIL_ACCOUNT===v.id?await venueEmailHash(v.billingEmail):null;a[v.id]={active:true,customerId:v.customerId,termsConfirmed:true,dueUponReceipt:true,deliveryMethod:'SHARE_MANUALLY',acceptedPaymentMethods:methods,...(autoEmailRecipientHash?{autoEmailRecipientHash}:{})};}return Object.assign(Object.create(env),{EXCURSION_VENUE_ACCOUNTS:JSON.stringify(a)})},
  // Owner-reviewed manual Quo request: validate against the current encrypted registry.
  async manualRequester(actor,accountId,phone){
   if(!owner(actor)||!venueProviderEnabled(env)||!id(accountId)||typeof phone!=='string'||normalizeRiderPhone(phone)!==phone)return null;
   const s=await read(),a=Object.hasOwn(s.accounts,accountId)?s.accounts[accountId]:null;
   if(!a||a.status!=='active'||a.requestersConfirmed!==true||a.termsConfirmed!==true||!a.representatives.some(r=>r.phone===phone))return null;
   return {id:a.id,active:true,activatedAt:a.activatedAt,revision:a.revision};
  },
  async sponsorship(accountId,fareCents,aboveThresholdApproved=false){const s=await read();if(!Object.hasOwn(s.accounts,accountId))return undefined;const a=s.accounts[accountId];return venueProviderEnabled(env)&&a.status==='active'&&(a.fareApprovalThresholdCents===null||fareCents<=a.fareApprovalThresholdCents||aboveThresholdApproved===true)?{id:a.id,active:true,activatedAt:a.activatedAt}:null}
 });
}
