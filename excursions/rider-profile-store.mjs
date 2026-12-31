import {normalizeProductionEnv} from './production-config.mjs';
// Internal SQLite profile store. One instance per canonical rider ID.
// No public route. Seed only from reviewed migration after legacy writes are fenced.
import {DurableObject} from 'cloudflare:workers';
import {validateOwnedProfilePatch} from './owned-profile-patch.mjs';
import {normalizeRiderPhone} from './verified-phone-login.mjs';
const validId=id=>typeof id==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(id);
export class RiderProfileStore extends DurableObject{
 constructor(ctx,env){
  super(ctx,env);
  normalizeProductionEnv(env);
  this.storage=ctx.storage;this.sql=ctx.storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS rider_profile (slot INTEGER PRIMARY KEY CHECK(slot=1), rider_id TEXT NOT NULL, body TEXT NOT NULL)');
 }
 // Internal methods only; caller must authenticate and route to the canonical ID.
 seed(id,profile){
  if(!validId(id)||profile?.riderId!==id||!normalizeRiderPhone(profile.phone))throw Error('Invalid profile');
  const body=JSON.stringify(profile);
  if(body.length>32768)throw Error('Profile too large');
  return this.storage.transactionSync(()=>{
   if(this.sql.exec('SELECT slot FROM rider_profile WHERE slot=1').toArray().length)throw Error('Profile already initialized');
   this.sql.exec('INSERT INTO rider_profile VALUES (1,?,?)',id,body);
   return {ok:true};
  });
 }
 read(id){
  if(!validId(id))throw Error('Invalid identity');
  const row=this.sql.exec('SELECT body FROM rider_profile WHERE slot=1 AND rider_id=?',id).toArray()[0];
  return row?JSON.parse(row.body):null;
 }
 update(id,input){
  if(!validId(id))throw Error('Invalid identity');
  const patch=validateOwnedProfilePatch(input);
  return this.storage.transactionSync(()=>{
   const current=this.read(id);
   if(!current||current.riderId!==id||!normalizeRiderPhone(current.phone))throw Error('Profile unavailable');
   const body=JSON.stringify({...current,...patch});
   if(body.length>32768)throw Error('Profile too large');
   this.sql.exec('UPDATE rider_profile SET body=? WHERE slot=1 AND rider_id=?',body,id);
   return {ok:true};
  });
 }
}
