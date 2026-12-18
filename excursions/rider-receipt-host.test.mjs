import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiderReceiptLoader,attachRiderReceipt} from './rider-receipt-host.mjs';
test('receipt loader uses same-origin authenticated read without cache',async()=>{
 let calls=0;
 const load=createRiderReceiptLoader(async(url,opts)=>{calls++;assert.equal(url,'/secure-rider/payment?id=a%26b');assert.equal(opts.method,'GET');assert.equal(opts.credentials,'same-origin');assert.equal(opts.cache,'no-store');assert.equal(opts.redirect,'error');return Response.json({bookingId:'a&b'})});
 assert.deepEqual(await load('a&b'),{bookingId:'a&b'});await assert.rejects(load(''));assert.equal(calls,1);
});
test('receipt loader rejects login HTML, denial and mismatched booking',async()=>{
 for(const res of [new Response('<html>login</html>',{headers:{'content-type':'text/html'}}),Response.json({}, {status:401}),Response.json({bookingId:'other'})]){
  await assert.rejects(createRiderReceiptLoader(async()=>res)('a'));
 }
});
function cardFixture(){
 const children=[];
 const doc={createElement(){return {textContent:'',disabled:false,addEventListener(_,fn){this.click=fn},remove(){const i=children.indexOf(this);if(i>=0)children.splice(i,1)}}}};
 return {children,card:{ownerDocument:doc,isConnected:true,append(...nodes){children.push(...nodes)}}};
}
test('disabled receipt host adds no controls and performs no reads',()=>{
 const {card,children}=cardFixture();
 assert.equal(attachRiderReceipt(card,'a'),null);assert.equal(children.length,0);
});
test('receipt host mounts lazily, refreshes, and disposes',async()=>{
 const {card,children}=cardFixture();let mounts=0,refreshes=0,disposals=0;
 const host=attachRiderReceipt(card,'a',{enabled:true,mount(_,opts){assert.equal(opts.id,'a');mounts++;return {ready:Promise.resolve(),refresh:async()=>{refreshes++},dispose(){disposals++}}}});
 assert.equal(mounts,0);assert.equal(children[0].textContent,'View payment details');
 await children[0].click();assert.equal(mounts,1);assert.equal(children[0].disabled,false);
 await host.refresh();assert.equal(refreshes,1);assert.equal(mounts,1);
 host.dispose();await host.refresh();assert.equal(disposals,1);assert.equal(children.length,0);
});
test('receipt host allows retry after mount failure and ignores detached cards',async()=>{
 const {card,children}=cardFixture();let calls=0;
 const host=attachRiderReceipt(card,'a',{enabled:true,mount(){calls++;if(calls===1)throw Error('temporary');return {ready:Promise.resolve(),refresh:async()=>{},dispose(){}}}});
 await host.refresh();assert.equal(children[0].disabled,false);assert.equal(children[1].textContent,'Payment details unavailable.');
 await host.refresh();assert.equal(calls,2);card.isConnected=false;await host.refresh();assert.equal(calls,2);
});
