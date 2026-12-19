import test from 'node:test';
import assert from 'node:assert/strict';
import {handleStagingAdmin} from './staging-admin-host.mjs';
import {verifySquareSandboxLocation,diagnoseSquareSandboxLocation} from './staging-square-probe.mjs';
const origin='https://isolated.example',env={EXCURSION_ENVIRONMENT:'staging',EXCURSION_ADMIN_ENABLED:'true',EXCURSION_STAGING_ORIGIN:origin,EXCURSION_OWNER_EMAIL:'owner@example.test',EXCURSION_ACCESS_AUD:'stage-aud',EXCURSION_SQUARE_SANDBOX_CHECK:'true',SQUARE_SANDBOX_API_VERSION:'2026-01-22',SQUARE_SANDBOX_ACCESS_TOKEN:'fake-token',SQUARE_SANDBOX_LOCATION_ID:'location'};
const ctx=(aud='stage-aud',identity={email:'owner@example.test'})=>({access:{aud,async getIdentity(){return identity}}});
const request=(path='/secure-admin/staging-health',method='GET',site=origin,from=origin,body)=>new Request(site+path,{method,headers:{Origin:from,'Cf-Access-Authenticated-User-Email':'owner@example.test','Cf-Access-Jwt-Assertion':'forged','X-Role':'owner'},...(body===undefined?{}:{body})});
test('staging admin requires authenticated context with exact audience and owner',async()=>{
 for(const context of [{},ctx('live-aud'),ctx('stage-aud',{email:'other@example.test'}),ctx('stage-aud',{email:'owner@example.test',service_token_id:'service'}),{access:{aud:'stage-aud',getIdentity:async()=>{throw Error('private')}}}]){
  assert.equal((await handleStagingAdmin(request(),env,context)).status,403);
 }
 const res=await handleStagingAdmin(request(),env,ctx());assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,environment:'staging',ownerAuthenticated:true,squareProbeEnabled:true});
});
test('staging admin denies disabled, production, cross-host and unrecognized routes',async()=>{
 for(const e of [{...env,EXCURSION_ENVIRONMENT:'production'},{...env,EXCURSION_ADMIN_ENABLED:'false'}])assert.equal((await handleStagingAdmin(request(),e,ctx())).status,404);
 assert.equal((await handleStagingAdmin(request('/secure-admin/staging-health','GET','https://evil.example'),env,ctx())).status,404);
 assert.equal((await handleStagingAdmin(request('/secure-admin/rider-enrollment','POST'),env,ctx())).status,404);
 assert.equal((await handleStagingAdmin(request('/secure-admin/staging-health?token=x','POST'),env,ctx())).status,404);
});
test('health GET ignores query parameters without granting or reflecting authority',async()=>{
 const p='/secure-admin/staging-health?cf_access_test=opaque&token=x&role=owner';
 for(const context of [{},ctx('live-aud'),ctx('stage-aud',{email:'other@example.test'})])assert.equal((await handleStagingAdmin(request(p),env,context)).status,403);
 const res=await handleStagingAdmin(request(p),env,ctx());assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,environment:'staging',ownerAuthenticated:true,squareProbeEnabled:true});
 assert.equal(res.headers.get('Cache-Control'),'no-store');assert.equal(res.headers.get('Referrer-Policy'),'no-referrer');
 assert.equal((await handleStagingAdmin(request(p,'GET','https://evil.example'),env,ctx())).status,404);
 assert.equal((await handleStagingAdmin(request(p),{...env,EXCURSION_ADMIN_ENABLED:'false'},ctx())).status,404);
});
test('Square connectivity page is owner-only, does not call provider and contains no credentials',async()=>{
 let calls=0;const probe=async()=>{calls++;return true},p='/secure-admin/square-sandbox-test';
 for(const context of [{},ctx('live-aud'),ctx('stage-aud',{email:'other@example.test'})])assert.equal((await handleStagingAdmin(request(p+'?opaque=x'),env,context,{probe})).status,403);
 assert.equal((await handleStagingAdmin(request(p,'GET','https://evil.example'),env,ctx(),{probe})).status,404);
 assert.equal((await handleStagingAdmin(request(p,'POST'),env,ctx(),{probe})).status,405);
 const res=await handleStagingAdmin(request(p+'?token=do-not-reflect'),env,ctx(),{probe});assert.equal(res.status,200);const html=await res.text();assert.match(html,/Test Square Sandbox/);assert.match(html,/method:'POST'/);assert.doesNotMatch(html,/fake-token|do-not-reflect|owner@example.test/);assert.match(res.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);assert.equal(res.headers.get('Cache-Control'),'no-store');
 const disabled=await handleStagingAdmin(request(p),{...env,EXCURSION_SQUARE_SANDBOX_CHECK:'false'},ctx(),{probe});assert.match(await disabled.text(),/Test disabled/);assert.equal(calls,0);
});
test('Square probe requires owner, explicit gate, same origin and empty POST without credential disclosure',async()=>{
 let calls=0;const probe=async()=>{calls++;return true};
 const p='/secure-admin/square-sandbox-check';
 for(const [req,e,context,status] of [[request(p+'?token=x','POST'),env,ctx(),404],[request(p,'GET'),env,ctx(),405],[request(p,'POST',origin,'https://wrong.example'),env,ctx(),403],[request(p,'POST',origin,origin,'{}'),env,ctx(),400],[request(p,'POST'),{...env,EXCURSION_SQUARE_SANDBOX_CHECK:'false'},ctx(),404],[request(p,'POST'),env,{},403]])assert.equal((await handleStagingAdmin(req,e,context,{probe})).status,status);
 assert.equal(calls,0);
 const res=await handleStagingAdmin(request(p,'POST'),env,ctx(),{probe});assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,environment:'sandbox'});assert.equal(calls,1);
});
test('Square probe accepts zero-byte POST streams but rejects actual payloads',async()=>{
 const p='/secure-admin/square-sandbox-check';let calls=0;const probe=async()=>{calls++;return true};
 for(const body of ['',new Uint8Array(0)]){
  const req=request(p,'POST',origin,origin,body);assert.notEqual(req.body,null);
  assert.equal((await handleStagingAdmin(req,env,ctx(),{probe})).status,200);
 }
 const stream=new ReadableStream({start(c){c.close()}});
 const empty=new Request(origin+p,{method:'POST',headers:{Origin:origin,'Content-Length':'0'},body:stream,duplex:'half'});
 assert.equal((await handleStagingAdmin(empty,env,ctx(),{probe})).status,200);
 for(const body of [' ','{}',new Uint8Array([0])]){
  const req=new Request(origin+p,{method:'POST',headers:{Origin:origin,'Content-Length':'0'},body});
  assert.equal((await handleStagingAdmin(req,env,ctx(),{probe})).status,400);
 }
 const nonemptyLength=new Request(origin+p,{method:'POST',headers:{Origin:origin,'Content-Length':'1'}});
 assert.equal((await handleStagingAdmin(nonemptyLength,env,ctx(),{probe})).status,400);
 assert.equal(calls,3);
});
test('Square location check uses only read-only Sandbox URL and exact returned capability',async()=>{
 const location={id:'location',status:'ACTIVE',currency:'USD',capabilities:['CREDIT_CARD_PROCESSING'],name:'private'};
 let calls=0;const fetcher=async(u,o)=>{calls++;assert.equal(u,'https://connect.squareupsandbox.com/v2/locations/location');assert.equal(o.method,'GET');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer fake-token');return Response.json({location})};
 assert.equal(await verifySquareSandboxLocation(env,fetcher),true);
 for(const e of [{...env,EXCURSION_ENVIRONMENT:'production'},{...env,EXCURSION_SQUARE_SANDBOX_CHECK:'false'},{...env,SQUARE_SANDBOX_ACCESS_TOKEN:''},{...env,SQUARE_SANDBOX_LOCATION_ID:'main'}])assert.equal(await verifySquareSandboxLocation(e,fetcher),false);
 assert.equal(calls,1);
 for(const patch of [{id:'another'},{currency:'CAD'},{status:'INACTIVE'},{capabilities:[]}])assert.equal(await verifySquareSandboxLocation(env,async()=>Response.json({location:{...location,...patch}})),false);
 assert.equal(await verifySquareSandboxLocation(env,async()=>{throw Error('secret provider error')}),false);
});

test('Square diagnostics return only allowlisted reasons, never response or credentials',async()=>{
 for(const [status,reason] of [[401,'SQUARE_AUTH'],[403,'SQUARE_AUTH'],[404,'SQUARE_NOT_FOUND'],[429,'SQUARE_RATE_LIMIT'],[400,'SQUARE_REQUEST_REJECTED'],[500,'SQUARE_UNAVAILABLE']]){
  const r=await diagnoseSquareSandboxLocation(env,async()=>Response.json({secret:'do-not-expose'},{status}));assert.deepEqual(r,{ok:false,reason});
 }
 assert.deepEqual(await diagnoseSquareSandboxLocation(env,async()=>Response.json({location:{id:'location',status:'ACTIVE',currency:'USD',capabilities:[]}})),{ok:false,reason:'LOCATION_CAPABILITY'});
 assert.deepEqual(await diagnoseSquareSandboxLocation({...env,SQUARE_SANDBOX_ACCESS_TOKEN:''}),{ok:false,reason:'TOKEN_MISSING'});
 const req=request('/secure-admin/square-sandbox-check','POST');
 const result=await handleStagingAdmin(req,env,ctx(),{probe:async()=>({ok:false,reason:'private raw error'})});assert.deepEqual(await result.json(),{ok:false,environment:'sandbox',reason:'UNKNOWN'});
});
