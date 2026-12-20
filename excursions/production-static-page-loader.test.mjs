import test from 'node:test';import assert from 'node:assert/strict';import {createProductionStaticPageLoader} from './production-static-page-loader.mjs';import {createProductionWorkerHost} from './production-worker-host.mjs';import {createDriverPageRelease} from './production-driver-page-release.mjs';
const origin='https://example.test',html='<!doctype html><html><head></head><body><script>window.__brcSecureDriverRelease===true</script></body></html>';
test('pinned permanent pages use the internal asset binding, never network fallback',async()=>{
 const calls=[],env={EXCURSION_RIDER_ORIGIN:origin,RIDER_STATIC_ORIGIN:'https://older.example',RELEASE_PAGES:{fetch:async r=>{calls.push(r.url);return new Response(html,{headers:{'Content-Type':'text/html'}})}}};
 const load=createProductionStaticPageLoader(env,{fetcher:()=>assert.fail('network fallback')});
 for(const path of ['/command-center.html','/admin-driver.html','/rider/myride.html'])assert.equal((await load(path)).status,200);
 assert.deepEqual(calls,['/command-center.html','/admin-driver.html','/rider/myride.html'].map(p=>origin+'/__brc-release-pages'+p));
 for(const path of ['/../command-center.html','/command-center.html?x=1','https://outside.test/','/unknown'])await assert.rejects(load(path));
 env.RELEASE_PAGES.fetch=async()=>new Response('',{status:404});assert.equal((await load('/command-center.html')).status,404);
});
test('direct internal asset URL and disabled driver page remain hidden',async()=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_RIDER_ORIGIN:origin,RELEASE_PAGES:{fetch:()=>assert.fail('unreleased page was read')}};
 const loadPage=createProductionStaticPageLoader(env);
 const host=createProductionWorkerHost({origin,loadPage,routeRiderAuth:()=>assert.fail()});
 assert.equal((await host(new Request(origin+'/__brc-release-pages/command-center.html'),env)).status,404);
 const driver=createDriverPageRelease({origin,loadPage,authenticate:async()=>({role:'owner',id:'owner'})});
 assert.equal((await driver(new Request(origin+'/secure-admin/command-center'),env)).status,404);
});
