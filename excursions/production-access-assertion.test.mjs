import test from 'node:test';import assert from 'node:assert/strict';import {createAccessAssertionVerifier} from './production-access-assertion.mjs';
const env={EXCURSION_ACCESS_ISSUER:'https://test.cloudflareaccess.com',EXCURSION_ACCESS_AUD:'aud',EXCURSION_OWNER_EMAIL:'owner@example.test',EXCURSION_RIDER_ORIGIN:'https://example.test'},time=1760000000000;
const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
async function fixture(){
 const key=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const jwk={...await crypto.subtle.exportKey('jwk',key.publicKey),kid:'test-key',alg:'RS256',use:'sig'};
 let calls=0;const verify=createAccessAssertionVerifier({now:()=>time,fetcher:async(url,o)=>{calls++;assert.equal(url,env.EXCURSION_ACCESS_ISSUER+'/cdn-cgi/access/certs');assert.equal(o.redirect,'error');return Response.json({keys:[jwk]})}});
 const claims={iss:env.EXCURSION_ACCESS_ISSUER,aud:[env.EXCURSION_ACCESS_AUD],type:'app',sub:'owner-id',email:env.EXCURSION_OWNER_EMAIL,iat:time/1000-60,nbf:time/1000-60,exp:time/1000+600};
 async function token(patch={},head={}){const h=enc({alg:'RS256',typ:'JWT',kid:'test-key',...head}),p=enc({...claims,...patch}),sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key.privateKey,new TextEncoder().encode(h+'.'+p));return h+'.'+p+'.'+Buffer.from(sig).toString('base64url')}
 const req=t=>new Request(env.EXCURSION_RIDER_ORIGIN+'/secure-admin/migration',{headers:{'Cf-Access-Jwt-Assertion':t}});
 return {verify,token,req,calls:()=>calls};
}
test('valid signed owner assertion authenticates with static assets and caches only trusted keys',async()=>{
 const f=await fixture(),r=f.req(await f.token());assert.equal(await f.verify(r,env),true);assert.equal(await f.verify(r,env),true);assert.equal(f.calls(),1);
});
test('invalid claims, service tokens, missing assertions, wrong algorithm and tampered signatures fail closed',async()=>{
 const f=await fixture();for(const patch of [{iss:'https://other.cloudflareaccess.com'},{aud:['other']},{email:'other@example.test'},{type:'org'},{sub:''},{common_name:'service.access'},{service_token_status:true},{exp:time/1000},{nbf:time/1000+60}])assert.equal(await f.verify(f.req(await f.token(patch)),env),false);
 assert.equal(f.calls(),0);assert.equal(await f.verify(f.req(await f.token({},{alg:'none'})),env),false);assert.equal(await f.verify(new Request(env.EXCURSION_RIDER_ORIGIN,{headers:{'Cf-Access-Authenticated-User-Email':env.EXCURSION_OWNER_EMAIL}}),env),false);
 const t=await f.token(),[h,p,s]=t.split('.');assert.equal(await f.verify(f.req(h+'.'+p+'.'+(s[0]==='A'?'B':'A')+s.slice(1)),env),false);
 assert.equal(await f.verify(f.req(t),{...env,EXCURSION_ACCESS_ISSUER:'https://attacker.example'}),false);
});
