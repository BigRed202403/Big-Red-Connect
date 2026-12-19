import {DurableObject} from 'cloudflare:workers';
import {eligibleRequest,createSyntheticPhoneFixture,routeSyntheticPhoneFixture} from './synthetic-phone-fixture.mjs';
const hidden=()=>Response.json({error:'not found'},{status:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export class SyntheticPhoneFixture extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.fixtureCtx=ctx;this.fixtureEnv=env}
 async fetch(req){
  if(!eligibleRequest(req,this.fixtureEnv))return hidden();
  try{
   // The only caller is this separate Worker after runtime Access authorization.
   const host=await this.fixtureCtx.blockConcurrencyWhile(()=>createSyntheticPhoneFixture({ctx:this.fixtureCtx,env:this.fixtureEnv}));
   return await host(req);
  }catch{return hidden()}
 }
}
export default {fetch:routeSyntheticPhoneFixture};
