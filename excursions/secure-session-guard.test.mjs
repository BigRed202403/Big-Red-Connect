import test from 'node:test';
import assert from 'node:assert/strict';
import {createSecureSessionGuard} from '../rider/secure-session-guard.mjs';
test('foreground activity only, throttled, no automatic requests',async()=>{
 let now=0,visible=false;const calls=[];
 const guard=createSecureSessionGuard({clock:()=>now,visible:()=>visible,request:async(url,opts)=>{calls.push(url);assert.equal(opts.credentials,'same-origin');assert.equal(opts.method,'POST');return {ok:true}}});
 assert.equal(calls.length,0);
 await guard.activity();assert.equal(calls.length,0);
 visible=true;assert.equal(await guard.activity(),true);
 now=299999;await guard.activity();assert.equal(calls.length,1);
 now=300000;await guard.activity();assert.equal(calls.length,2);
 assert.ok(calls.every(x=>x==='/secure-rider/login/inbound/renew'));
});
test('logout waits for pending renewal and prevents subsequent renewal',async()=>{
 let release;const calls=[];
 const guard=createSecureSessionGuard({visible:()=>true,request:async url=>{calls.push(url);if(url.endsWith('/renew'))await new Promise(r=>release=r);return {ok:true}}});
 const activity=guard.activity();await Promise.resolve();
 const logout=guard.logout();await guard.activity();assert.equal(calls.length,1);
 release();await activity;assert.equal(await logout,true);
 await guard.activity();assert.equal(calls.length,2);assert.ok(calls[1].endsWith('/logout'));
});
test('temporary network failure does not revoke and logout can be retried',async()=>{
 let now=0,fail=true;const calls=[];
 const guard=createSecureSessionGuard({clock:()=>now,visible:()=>true,request:async url=>{calls.push(url);if(fail)throw Error('offline');return {ok:true}}});
 assert.equal(await guard.activity(),false);
 assert.equal(await guard.logout(),false);
 fail=false;now=300000;assert.equal(await guard.activity(),true);
 assert.equal(await guard.logout(),true);
 assert.equal(calls.length,4);
});

test('explicit mount accepts trusted events and removes listeners on disposal',async()=>{
 const {mountSecureSessionGuard}=await import('../rider/secure-session-guard.mjs');
 const listeners=new Map();let activities=0,logouts=0;
 const target={addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{assert.equal(listeners.get(name),fn);listeners.delete(name)}};
 const mounted=mountSecureSessionGuard({target,guard:{activity:async()=>{activities++},logout:async()=>{logouts++;return true}}});
 assert.equal(activities,0);assert.equal(listeners.size,4);
 listeners.get('pointerdown')({isTrusted:false});assert.equal(activities,0);
 listeners.get('keydown')({isTrusted:true});assert.equal(activities,1);
 assert.equal(await mounted.logout(),true);assert.equal(logouts,1);
 mounted.dispose();assert.equal(listeners.size,0);
});

test('canonical identity must match before browser controller mounts',async()=>{
 const {connectAuthenticatedRiderGuard}=await import('../rider/secure-session-guard.mjs');
 let mounts=0;
 const target={addEventListener:()=>mounts++,removeEventListener:()=>mounts--};
 for(const request of [async()=>({ok:false}),async()=>{throw Error('offline')},async()=>({ok:true,json:async()=>({riderId:'other'})})]){
  assert.equal(await connectAuthenticatedRiderGuard({target,request,expectedRiderId:'rider-one'}),null);
  assert.equal(mounts,0);
 }
 const request=async(url,opts)=>{assert.equal(url,'/secure-rider/identity');assert.equal(opts.credentials,'same-origin');return {ok:true,json:async()=>({riderId:'rider-one'})}};
 const guard=await connectAuthenticatedRiderGuard({target,request,expectedRiderId:'rider-one'});
 assert.ok(guard);assert.equal(mounts,4);guard.dispose();assert.equal(mounts,0);
});
