// Internal SQLite Durable Object; never expose its stub directly to riders.
// All booking classifications must use the same driver-keyed instance.
// Not deployed; the existing Bookings Worker must authenticate and authorize commands.
export class ReservationLock {
  constructor(ctx) {
    this.storage=ctx.storage;
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, state TEXT NOT NULL, expires_ms INTEGER, buffer_ms INTEGER NOT NULL DEFAULT 0)");
  }
  async fetch(request) {
    if(request.method!=="POST") return new Response("Method not allowed",{status:405});
    let c; try {c=await request.json();} catch {return new Response("Invalid JSON",{status:400});}
    if(!c || typeof c.id!=="string" || !c.id.trim() || c.id.length>200) return Response.json({error:"invalid id"},{status:400});
    const now=Date.now();
    const result=this.storage.transactionSync(()=>this.apply(c,now));
    return Response.json(result,{status:result.ok?200:409});
  }
  apply(c,now,{completedStandardBuffers=[],bufferOverride=false,ownerCorrection=false}={}) {
    const sql=this.sql, valid=n=>Number.isSafeInteger(n)&&n>=0;
    const fail=error=>({ok:false,error});
    sql.exec("DELETE FROM reservations WHERE (state='hold' AND expires_ms<=?) OR (state='buffer' AND end_ms<=?)",now,now);
    const current=sql.exec("SELECT * FROM reservations WHERE id=?",c.id).toArray()[0];
    const candidates=new Set(c.action==="reserve"?completedStandardBuffers:[]);
    const conflicts=(start,end)=>sql.exec("SELECT id,state FROM reservations WHERE id<>? AND ((start_ms<? AND end_ms>?) OR (state='active' AND (end_ms<=? OR ?<=?)))",c.id,end,start,now,start,now).toArray();
    const conflict=(start,end)=>conflicts(start,end).length>0;
    if(c.action==="hold" || c.action==="reserve") {
      const {startMs,endMs,expiresMs,bufferMs=0}=c;
      if(!valid(startMs)||!valid(endMs)||endMs<=Math.max(startMs,now)||!valid(bufferMs)||bufferMs>=endMs-startMs) return fail("invalid window");
      if(current&&!(ownerCorrection&&c.reopen===true&&c.action==="reserve"&&current.state==="buffer")) return fail("reservation already exists");
      if(c.action==="hold"&&(!valid(expiresMs)||expiresMs<=now||expiresMs>=endMs)) return fail("invalid expiry");
      const collisions=conflicts(startMs,endMs);
      if(collisions.some(r=>r.state!=="buffer"||!candidates.has(r.id)))return fail("dispatch conflict");
      if(collisions.length&&!bufferOverride)return fail("completed standard buffer approval required");
      if(current&&ownerCorrection&&c.reopen===true)sql.exec("DELETE FROM reservations WHERE id=? AND state='buffer'",c.id);
      sql.exec("INSERT INTO reservations VALUES (?,?,?,?,?,?)",c.id,startMs,endMs,c.action==="hold"?"hold":"confirmed",c.action==="hold"?expiresMs:null,bufferMs);
      if(bufferOverride)for(const r of collisions)sql.exec("DELETE FROM reservations WHERE id=? AND state='buffer'",r.id);
      return {ok:true};
    }
    if(!current) return fail("reservation not found");
    if(c.action==="confirm") {
      if(current.state!=="hold"||conflict(current.start_ms,current.end_ms)) return fail("confirmation blocked");
      sql.exec("UPDATE reservations SET state='confirmed',expires_ms=NULL WHERE id=?",c.id);
    } else if(c.action==="reschedule_hold") {
      const {startMs,endMs,bufferMs=0,expiresMs}=c;
      if(!ownerCorrection||current.state!=="hold"||!valid(startMs)||!valid(endMs)||startMs<now||endMs<=startMs||!valid(bufferMs)||bufferMs>=endMs-startMs||!valid(expiresMs)||expiresMs<=now||expiresMs>current.expires_ms||expiresMs>=endMs||conflict(startMs,endMs))return fail("hold reschedule blocked");
      sql.exec("UPDATE reservations SET start_ms=?,end_ms=?,buffer_ms=?,expires_ms=? WHERE id=?",startMs,endMs,bufferMs,expiresMs,c.id);
    } else if(c.action==="reschedule") {
      const {startMs,endMs,bufferMs=0}=c;
      if(current.state!=="confirmed"||!valid(startMs)||!valid(endMs)||endMs<=Math.max(startMs,now)||!valid(bufferMs)||bufferMs>=endMs-startMs||conflict(startMs,endMs))return fail("reschedule blocked");
      sql.exec("UPDATE reservations SET start_ms=?,end_ms=?,buffer_ms=? WHERE id=?",startMs,endMs,bufferMs,c.id);
    } else if(c.action==="start") {
      if(current.state!=="confirmed" || now<current.start_ms) return fail("start blocked");
      if(sql.exec("SELECT id FROM reservations WHERE id<>? AND (state='active' OR (state='buffer' AND end_ms>?)) LIMIT 1",c.id,now).toArray().length) return fail("another ride active or buffer in effect");
      sql.exec("UPDATE reservations SET state='active' WHERE id=?",c.id);
    } else if(c.action==="correct_active_to_confirmed") {
      if(!ownerCorrection||current.state!=="active"||current.end_ms<=now||conflict(current.start_ms,current.end_ms))return fail("status correction blocked");
      sql.exec("UPDATE reservations SET state='confirmed' WHERE id=?",c.id);
    } else if(c.action==="extend") {
      if(!["confirmed","active"].includes(current.state)||!valid(c.endMs)||c.endMs<=Math.max(current.end_ms,now)||conflict(current.start_ms,c.endMs)) return fail("extension blocked");
      sql.exec("UPDATE reservations SET end_ms=? WHERE id=?",c.endMs,c.id);
    } else if(c.action==="finish") {
      if(current.state!=="active") return fail("finish blocked");
      if(current.buffer_ms===0) sql.exec("DELETE FROM reservations WHERE id=?",c.id);
      else sql.exec("UPDATE reservations SET state='buffer',start_ms=?,end_ms=? WHERE id=?",now,now+current.buffer_ms,c.id);
    } else if(c.action==="cancel") {
      if(!["hold","confirmed"].includes(current.state)) return fail("cancel blocked");
      sql.exec("DELETE FROM reservations WHERE id=?",c.id);
    } else return fail("unknown command");
    return {ok:true};
  }
}
