import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createProductionStaticPageLoader} from './production-static-page-loader.mjs';import {releasePages} from './production-static-page-content.mjs';import {createProductionWorkerHost} from './production-worker-host.mjs';import {createDriverPageRelease} from './production-driver-page-release.mjs';
const origin='https://example.test';
test('bundled pages exactly match all seven canonical permanent page sources',async()=>{
 assert.equal(Object.keys(releasePages).length,7);const load=createProductionStaticPageLoader({EXCURSION_RIDER_ORIGIN:origin});
 for(const [path,html] of Object.entries(releasePages)){
  assert.equal(html,await readFile(new URL('..'+path,import.meta.url),'utf8'));
  const r=await load(path);assert.equal(r.status,200);assert.equal(await r.text(),html);
 }
 for(const path of ['/../command-center.html','/command-center.html?x=1','https://outside.test/','/unknown'])await assert.rejects(load(path));
 assert.equal((await createProductionStaticPageLoader({}, {pages:{}})('/command-center.html')).status,404);
});
test('direct internal asset URL and disabled driver page remain hidden',async()=>{
 const env={EXCURSION_ENVIRONMENT:'production',EXCURSION_RIDER_ORIGIN:origin};
 const loadPage=()=>assert.fail('unreleased page was read');
 const host=createProductionWorkerHost({origin,loadPage,routeRiderAuth:()=>assert.fail()});
 assert.equal((await host(new Request(origin+'/__brc-release-pages/command-center.html'),env)).status,404);
 const driver=createDriverPageRelease({origin,loadPage,authenticate:async()=>({role:'owner',id:'owner'})});
 assert.equal((await driver(new Request(origin+'/secure-admin/command-center'),env)).status,404);
});
