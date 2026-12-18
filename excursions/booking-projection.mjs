// KV is a read projection, never the dispatch authority. Only one coordinator
// instance may write this namespace. Immutable revision keys avoid stale overwrite.
export async function projectPending(sql,kv,{limit=25}={}){
 if(!kv||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error('invalid projection configuration');
 const rows=sql.exec('SELECT id,revision,record FROM booking_projection ORDER BY id LIMIT ?',limit).toArray();
 let written=0,failed=0;
 for(const row of rows){
  try{
   const key='excursion-projection:'+encodeURIComponent(row.id)+':'+row.revision;
   await kv.put(key,JSON.stringify({id:row.id,revision:row.revision,booking:JSON.parse(row.record)}));
   // A newer revision may have been committed during the await; never remove it.
   sql.exec('DELETE FROM booking_projection WHERE id=? AND revision=?',row.id,row.revision);
   written++;
  }catch{failed++;}
 }
 return {written,failed};
}
