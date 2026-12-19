import {DurableObject} from 'cloudflare:workers';
import {eligibleRequest,createSyntheticPhoneFixture,routeSyntheticPhoneFixture} from './synthetic-phone-fixture.mjs';
import {eligibleInboundFixture,createInboundFixture,routeInboundFixture} from './inbound-phone-staging.mjs';
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export class SyntheticPhoneFixture extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.fixtureCtx=ctx;this.fixtureEnv=env}
 async acceptInboundMessage(msg){
  if(this.fixtureEnv.PHONE_INBOUND_ENABLED!=='true')return false;
  try{const fixture=await this.fixtureCtx.blockConcurrencyWhile(()=>createInboundFixture({ctx:this.fixtureCtx,env:this.fixtureEnv}));return await fixture.acceptVerifiedMessage(msg)}catch{return false}
 }
 async fetch(req){
  if(this.fixtureEnv.PHONE_INBOUND_ENABLED==='true'){
   if(!eligibleInboundFixture(req,this.fixtureEnv))return hidden();
   try{const fixture=await this.fixtureCtx.blockConcurrencyWhile(()=>createInboundFixture({ctx:this.fixtureCtx,env:this.fixtureEnv}));return await fixture.fetch(req)}catch{return hidden()}
  }
  if(!eligibleRequest(req,this.fixtureEnv))return hidden();
  try{
   // The only caller is this separate Worker after runtime Access authorization.
   const host=await this.fixtureCtx.blockConcurrencyWhile(()=>createSyntheticPhoneFixture({ctx:this.fixtureCtx,env:this.fixtureEnv}));
   return await host(req);
  }catch{return hidden()}
 }
}
export default {fetch(req,env,ctx){return env.PHONE_INBOUND_ENABLED==='true'?routeInboundFixture(req,env,ctx):routeSyntheticPhoneFixture(req,env,ctx)}};
