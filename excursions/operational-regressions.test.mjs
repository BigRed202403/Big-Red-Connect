import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('permanent Discover wrapper loads the same version as adaptive trivia assets',()=>{
 const outer=read('discover/index.html'),inner=read('discover/index-v21-staged.html'),js=read('discover/discover-v21-staged.js');
 assert.match(outer,/index-v21-staged\.html\?v=20261218-adaptive4/);
 assert.match(inner,/discover-v21-staged\.js\?v=20261218-adaptive4/);
 assert.match(js,/nextButton\.scrollIntoView/);assert.match(js,/position: sticky/);assert.match(js,/setTimeout\(advanceTriviaRound, 1800\)/);
});
test('secure Command Center embeds exactly the same alert preference code as standalone page',()=>{
 const html=read('command-center.html'),gateway=read('bigred-admin-gateway-command-center.js');
 const line=gateway.split('\n').find(l=>l.startsWith('const commandCenterHTML = '));
 assert.equal(JSON.parse(line.slice('const commandCenterHTML = '.length,-1)),html);
 assert.match(html,/function alertPreference\(\)\{return alertEnabled\}/);
 assert.match(html,/alertEnabled=on;try\{localStorage\.setItem/);
});

test('protected fallback driver page embeds the same guarded dispatch and edit client',()=>{
 const html=read('admin-driver.html'),gateway=read('bigred-admin-gateway-command-center.js');
 const line=gateway.split('\n').find(l=>l.startsWith('const driverHTML = '));
 assert.equal(JSON.parse(line.slice('const driverHTML = '.length,-1)),html);
 assert.match(html,/window\.__brcSecureDriverRelease===true/);
 assert.match(html,/if\(secureDriverRelease\)return saveSecureEditFallback\(\)/);
});
