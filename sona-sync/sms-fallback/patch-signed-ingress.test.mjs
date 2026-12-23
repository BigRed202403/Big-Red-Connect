import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,copyFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHmac} from 'node:crypto';
import {patchSignedIngress} from './patch-signed-ingress.mjs';
const fixture=process.env.BRC_LIVE_FIXTURE_DIR;
test('rejects unknown source',()=>assert.throws(()=>patchSignedIngress('export default {}')));
test('actual signed ingress, isolated test only',{skip:!fixture},async t=>{
 const temp=await mkdtemp(join(tmpdir(),'brc-signed-'));
 try{
 const src=await readFile(join(fixture,'quo-inbound-webhook.mjs'),'utf8');
 await writeFile(join(temp,'quo-inbound-webhook.mjs'),patchSignedIngress(src));
 await copyFile(join(fixture,'verified-phone-login.mjs'),join(temp,'verified-phone-login.mjs'));
 const {createQuoInboundWebhook}=await import(pathToFileURL(join(temp,'quo-inbound-webhook.mjs')));
 const key=Buffer.alloc(32,7),now=1700000000000,origin='https://example.test',path='/webhooks/quo/inbound-verification',phone='+14055550101',businessPhone='+14055550102',orgId='ORtest',inboxId='PNtest';
 const verified=[],ordinary=[];
 const config={environment:'production',productionReady:true,enabled:true,secret:'whsec_'+key.toString('base64'),origin,orgId,inboxId,businessPhone,acceptVerifiedMessage:async m=>verified.push(m),acceptOrdinaryRideMessage:async m=>ordinary.push(m),now:()=>now};
 const handle=await createQuoInboundWebhook(config);
 const make=(text='RED',opts={})=>{
 const body=JSON.stringify({apiVersion:'2026-03-30',type:'message.received',data:{context:{orgId,phoneNumberId:inboxId,senderIdentifier:phone,recipientIdentifiers:[businessPhone],...opts.context},resource:{id:'ACmock123',direction:'incoming',status:'received',media:[],text,createdAt:new Date(now).toISOString(),...opts.resource}}});
 const stamp=String(now/1000),id='event-mock',sig=createHmac('sha256',key).update(id+'.'+stamp+'.'+body).digest('base64');
 return new Request(origin+path,{method:'POST',headers:{'Content-Type':'application/json','webhook-id':id,'webhook-timestamp':stamp,'webhook-signature':'v1,'+(opts.badSignature?'AAAA':sig)},body});
 };
 await t.test('valid verification remains exclusive',async()=>{const m='BRC VERIFY '+'a'.repeat(32);assert.equal((await handle(make(m))).status,204);assert.equal(verified.length,1);assert.equal(ordinary.length,0)});
 await t.test('valid ordinary message routed',async()=>{assert.equal((await handle(make())).status,204);assert.equal(ordinary.length,1);assert.equal(ordinary[0].text,'RED');assert.equal(verified.length,1)});
 for(const [label,text,opts,status] of [
 ['bad signature','RED',{badSignature:true},401],['wrong inbox','RED',{context:{phoneNumberId:'PNwrong'}},204],
 ['wrong org','RED',{context:{orgId:'ORwrong'}},204],['group','RED',{context:{recipientIdentifiers:[businessPhone,'+14055550103']}},204],
 ['media','RED',{resource:{media:[{}]}},204],['outgoing','RED',{resource:{direction:'outgoing'}},204],
 ['stale','RED',{resource:{createdAt:new Date(now-301000).toISOString()}},204],
 ['malformed code','BRC VERIFY malformed',{},204]
 ])await t.test(label,async()=>{assert.equal((await handle(make(text,opts))).status,status);assert.equal(ordinary.length,1);assert.equal(verified.length,1)});
 await t.test('unchanged when callback omitted',async()=>{const h=await createQuoInboundWebhook({...config,acceptOrdinaryRideMessage:undefined});assert.equal((await h(make())).status,204);assert.equal(ordinary.length,1)});
 await t.test('fallback failure does not retry ingress',async()=>{const h=await createQuoInboundWebhook({...config,acceptOrdinaryRideMessage:async()=>{throw Error('mock')}});assert.equal((await h(make())).status,204)});
 await t.test('verification failure remains retryable',async()=>{const h=await createQuoInboundWebhook({...config,acceptVerifiedMessage:async()=>{throw Error('mock')}});assert.equal((await h(make('BRC VERIFY '+'a'.repeat(32)))).status,503)});
 }finally{await rm(temp,{recursive:true,force:true})}
});
