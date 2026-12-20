import test from 'node:test';
import assert from 'node:assert/strict';
import {createSecureRiderLogout} from '../rider/secure-rider-logout.mjs';
test('logout revokes before clearing state and coalesces duplicate clicks',async()=>{
 const calls=[];
 const logout=createSecureRiderLogout({session:{logout:async()=>{calls.push('revoke');return true},dispose:()=>calls.push('dispose')},logoutOneSignal:async()=>calls.push('push'),clearLocalState:()=>calls.push('clear'),navigate:()=>calls.push('navigate')});
 const first=logout();assert.equal(logout(),first);assert.equal(await first,true);
 assert.deepEqual(calls,['revoke','dispose','push','clear','navigate']);
});
test('failed revocation preserves state; push failure does not block successful logout',async()=>{
 let success=false;const calls=[];
 const logout=createSecureRiderLogout({session:{logout:async()=>success,dispose:()=>calls.push('dispose')},logoutOneSignal:async()=>{throw Error('offline')},clearLocalState:()=>calls.push('clear'),navigate:()=>calls.push('navigate')});
 assert.equal(await logout(),false);assert.deepEqual(calls,[]);
 success=true;assert.equal(await logout(),true);assert.deepEqual(calls,['dispose','clear','navigate']);
});
