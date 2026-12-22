import test from 'node:test';import assert from 'node:assert/strict';import {verifyOnCheckoutReturn,safeAlternateUrl,appendApprovedAlternatePayment} from './rider-payment-options.mjs';
test('one verification after explicit checkout departure and return, not on initial focus or repeated focus',()=>{const events={},win={};const doc={visibilityState:'visible',addEventListener:(k,fn)=>events[k]=fn,removeEventListener:k=>delete events[k],defaultView:{addEventListener:(k,fn)=>win[k]=fn,removeEventListener:k=>delete win[k]}};let n=0;const c=verifyOnCheckoutReturn(doc,()=>n++);win.focus();assert.equal(n,0);c.arm();win.focus();assert.equal(n,0);doc.visibilityState='hidden';events.visibilitychange();doc.visibilityState='visible';events.visibilitychange();win.focus();assert.equal(n,1);c.arm();win.blur();win.focus();assert.equal(n,2);c.dispose();assert.equal(Object.keys(events).length,0);assert.equal(Object.keys(win).length,0)});

test('approved transfer only navigates after same approval is freshly verified; stale or external destinations denied',async()=>{
 let navigations=[];const make=tag=>({tag,children:[],setAttribute(){},append(...nodes){this.children.push(...nodes)},addEventListener(k,fn){this[k]=fn},remove(){this.removed=true}});
 const doc={createElement:make,defaultView:{location:{assign:url=>navigations.push(url)}}};const container=make('div');container.ownerDocument=doc;
 const a={state:'approved',purpose:'reservation',method:'venmo',amountCents:6000,revision:3,expiresMs:2000,url:'https://venmo.com/u/BigRedConnect'};
 assert.equal(safeAlternateUrl('venmo','https://venmo.com.evil.test/u/BigRedConnect'),null);
 assert.equal(safeAlternateUrl('cash_app','https://cash.app/$BigRedTransport1'), 'https://cash.app/$BigRedTransport1');
 assert.equal(appendApprovedAlternatePayment(container,a,{now:()=>1000,readLatest:async()=>({...a,revision:4})}),true);await container.children[1].click();assert.equal(navigations.length,0);
 const fresh=make('div');fresh.ownerDocument=doc;appendApprovedAlternatePayment(fresh,a,{now:()=>1000,readLatest:async()=>a});await fresh.children[1].click();assert.deepEqual(navigations,[a.url]);
 const expired=make('div');expired.ownerDocument=doc;appendApprovedAlternatePayment(expired,a,{now:()=>2000,readLatest:async()=>a});assert.equal(expired.children.length,1);
});
