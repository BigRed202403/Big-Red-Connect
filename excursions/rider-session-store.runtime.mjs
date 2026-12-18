import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
const source=await readFile(new URL('./rider-session-store.mjs',import.meta.url),'utf8');
// RPC requires the Cloudflare DurableObject base class. The runtime harness
// exercises the production storage implementation through a private wrapper.
test('SQLite session storage persists, rejects duplicate digests, revokes and prunes',async t=>{
 const script="import {DurableObject} from 'cloudflare:workers';\n"+source+"\nexport class Store extends DurableObject {constructor(ctx,env){super(ctx,env);this.impl=new RiderSessionStore(ctx)} create(...a){return this.impl.create(...a)} get(...a){return this.impl.get(...a)} delete(...a){return this.impl.delete(...a)} pruneExpired(...a){return this.impl.pruneExpired(...a)} fetch(r){return this.impl.fetch(r)}}\nexport default {fetch(){return new Response('Not found',{status:404})}}";
 const mf=new Miniflare({modules:true,script,compatibilityDate:'2025-01-01',durableObjects:{SESSIONS:{className:'Store',useSQLite:true}}});
 t.after(()=>mf.dispose());
 const ns=await mf.getDurableObjectNamespace('SESSIONS'),s=ns.getByName('test');
 const snapshot=async key=>{const v=await s.get(key);return v===null?null:{riderId:await v.riderId,issuedAt:await v.issuedAt,expiresAt:await v.expiresAt}};
 const a='a'.repeat(64),b='b'.repeat(64),r={riderId:'verified-rider',issuedAt:1000,expiresAt:3000};
 await s.create(a,r);assert.deepEqual(await snapshot(a),r);
 await assert.rejects(s.create(a,{...r,riderId:'other'}));assert.deepEqual(await snapshot(a),r);
 await assert.rejects(s.create('raw-token',r));assert.equal(await s.get('raw-token'),null);
 await s.create(b,{...r,expiresAt:4000});await s.pruneExpired(3000);
 assert.equal(await s.get(a),null);assert.equal((await snapshot(b)).riderId,r.riderId);
 await s.delete(b);assert.equal(await s.get(b),null);
 assert.equal((await s.fetch('https://internal.invalid/')).status,404);
});
