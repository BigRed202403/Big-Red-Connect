// Private SQLite Durable Object. No public fetch routes. Bind only to the
// isolated authenticated host; never to legacy client-facing profile APIs.
const digestOk=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
export class RiderSessionStore {
 constructor(ctx){
  this.ctx=ctx;this.sql=ctx.storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS rider_sessions (digest TEXT PRIMARY KEY, rider_id TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)');
  this.sql.exec('CREATE INDEX IF NOT EXISTS rider_sessions_expiry ON rider_sessions(expires_at)');
 }
 async fetch(){return new Response('Not found',{status:404})}
 async create(key,record){
  if(!digestOk(key)||typeof record?.riderId!=='string'||!record.riderId||record.riderId.length>200||record.riderId.trim()!==record.riderId||!Number.isSafeInteger(record.issuedAt)||!Number.isSafeInteger(record.expiresAt)||record.expiresAt<=record.issuedAt||record.expiresAt-record.issuedAt>43200000)throw Error('Invalid session');
  this.sql.exec('INSERT INTO rider_sessions(digest,rider_id,issued_at,expires_at) VALUES(?,?,?,?)',key,record.riderId,record.issuedAt,record.expiresAt);
 }
 async get(key){
  if(!digestOk(key))return null;
  const row=this.sql.exec('SELECT rider_id,issued_at,expires_at FROM rider_sessions WHERE digest=?',key).toArray()[0];
  return row?{riderId:row.rider_id,issuedAt:row.issued_at,expiresAt:row.expires_at}:null;
 }
 async delete(key){if(digestOk(key))this.sql.exec('DELETE FROM rider_sessions WHERE digest=?',key)}
 // Call from trusted maintenance only. Expiry is independently checked on
 // every authentication; deletion is hygiene, not an authorization boundary.
 async pruneExpired(now=Date.now()){
  if(!Number.isSafeInteger(now))throw Error('Invalid clock');
  this.sql.exec('DELETE FROM rider_sessions WHERE digest IN (SELECT digest FROM rider_sessions WHERE expires_at<=? ORDER BY expires_at LIMIT 500)',now);
 }
}
