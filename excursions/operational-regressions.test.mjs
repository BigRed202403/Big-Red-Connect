import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {releasePages} from './production-static-page-content.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('permanent Discover wrapper loads current holiday and adaptive trivia assets',()=>{
 const outer=read('discover/index.html'),inner=read('discover/index-v21-staged.html'),js=read('discover/discover-v21-staged.js');
 // Match the current holiday revision across the wrapper and its holiday assets;
 // the independently versioned adaptive engine retains its own cache key.
 const version=outer.match(/index-v21-staged\.html\?v=([A-Za-z0-9-]+)/)?.[1];
 assert.ok(version);assert.ok(inner.includes('holiday-mode.css?v='+version));assert.ok(inner.includes('holiday-mode.js?v='+version));
 assert.match(inner,/discover-v21-staged\.js\?v=20261218-adaptive4/);
 assert.match(js,/nextButton\.scrollIntoView/);assert.match(js,/position: sticky/);assert.match(js,/setTimeout\(advanceTriviaRound, 1800\)/);
});
test('secure Command Center embeds exactly the same alert preference code as standalone page',()=>{
 const html=releasePages['/command-center.html'],gateway=read('bigred-admin-gateway-command-center.js');
 const line=gateway.split('\n').find(l=>l.startsWith('const commandCenterHTML = '));
 assert.equal(JSON.parse(line.slice('const commandCenterHTML = '.length,-1)),html);
 assert.match(html,/function alertPreference\(\)\{return alertEnabled\}/);
 assert.match(html,/alertEnabled=on;try\{localStorage\.setItem/);
});

test('protected fallback driver page embeds the same guarded dispatch and edit client',()=>{
 const html=releasePages['/admin-driver.html'],gateway=read('bigred-admin-gateway-command-center.js');
 const line=gateway.split('\n').find(l=>l.startsWith('const driverHTML = '));
 assert.equal(JSON.parse(line.slice('const driverHTML = '.length,-1)),html);
 assert.match(html,/window\.__brcSecureDriverRelease===true/);
 assert.match(html,/if\(secureDriverRelease\)return saveSecureEditFallback\(\)/);
});
