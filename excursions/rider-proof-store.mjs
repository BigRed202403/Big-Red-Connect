// Private proof storage. All redemption operations run atomically in SQLite.
// No public endpoint, raw proof token, or client-controlled identity mapping.
const validKey=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
export class RiderProofStore {
 constructor(ctx){this.storage=ctx.storage;this.sql=ctx.storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS rider_proofs (digest TEXT PRIMARY KEY, rider_id TEXT NOT NULL, expires_at INTEGER NOT NULL)');
  this.sql.exec('CREATE INDEX IF NOT EXISTS rider_proofs_expiry ON rider_proofs(expires_at)');
 }
 async fetch(){return new Response('Not found',{status:404})}
 async create(key,record){
  if(!validKey(key)||typeof record?.riderId!=='string'||!record.riderId||record.riderId.length>200||record.riderId.trim()!==record.riderId||!Number.isSafeInteger(record.expiresAt))throw Error('Invalid proof');
  this.sql.exec('INSERT INTO rider_proofs VALUES(?,?,?)',key,record.riderId,record.expiresAt);
 }
 async consume(key,now){
  if(!validKey(key)||!Number.isSafeInteger(now))return null;
  return this.storage.transactionSync(()=>{
   const row=this.sql.exec('SELECT rider_id,expires_at FROM rider_proofs WHERE digest=?',key).toArray()[0];
   if(!row)return null;
   this.sql.exec('DELETE FROM rider_proofs WHERE digest=?',key);
   return row.expires_at>now?{riderId:row.rider_id,expiresAt:row.expires_at}:null;
  });
 }
 async pruneExpired(now=Date.now()){
  if(!Number.isSafeInteger(now))throw Error('Invalid clock');
  this.sql.exec('DELETE FROM rider_proofs WHERE digest IN (SELECT digest FROM rider_proofs WHERE expires_at<=? ORDER BY expires_at LIMIT 500)',now);
 }
}
