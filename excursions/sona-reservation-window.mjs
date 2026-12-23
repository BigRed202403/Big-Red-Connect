// Private read-only authority. No rider identity, addresses or payment references returned.
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id);
const whole=n=>Number.isSafeInteger(n)&&n>=0;
export function readSonaReservationWindow(sql,id,now=Date.now()){
 if(!validId(id)||!whole(now))return null;
 const row=sql.exec('SELECT record FROM booking_state WHERE id=?',id).toArray()[0];
 const lock=sql.exec('SELECT state,start_ms,end_ms FROM reservations WHERE id=?',id).toArray()[0];
 if(!row||!lock||!['confirmed','active'].includes(lock.state))return null;
 const b=JSON.parse(row.record),w=b.window;
 if(b.id!==id||!['confirmed','active'].includes(b.status)||!whole(w?.startMs)||!whole(w?.endMs)||w.endMs<=w.startMs||w.endMs-w.startMs>26*3600000||w.endMs<=now||lock.start_ms!==w.startMs||lock.end_ms!==w.endMs)return null;
 if(b.kind==='standard'){
  const r=sql.exec('SELECT record FROM standard_rider_records WHERE id=?',id).toArray()[0];
  const standard=r?JSON.parse(r.record):null;
  if(standard?.id!==id||standard.type!=='RESERVATION'||!['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP'].includes(standard.status)||(b.reservationRequiredCents??0)>(b.reservationPaidCents??0))return null;
 }else if(b.driverApproved!==true||!whole(b.paidCents)||b.paidCents<6000)return null;
 return {bookingId:id,startsAt:w.startMs,endsAt:w.endMs};
}

// Owner-only selector: bounded and stripped of personal or financial data.
export function listSonaReservationWindows(sql,now=Date.now()){
 if(!whole(now))throw Error('invalid clock');
 const rows=sql.exec("SELECT id, COALESCE(json_extract(record,'$.kind'),'excursion') AS kind FROM booking_state WHERE json_extract(record,'$.status') IN ('confirmed','active') AND json_extract(record,'$.window.endMs')>? ORDER BY json_extract(record,'$.window.startMs') LIMIT 101",now).toArray();
 if(rows.length>100)throw Error('reservation list requires review');
 return rows.flatMap(row=>{const w=readSonaReservationWindow(sql,row.id,now);return w?[{...w,kind:row.kind==='standard'?'standard':'excursion'}]:[]});
}
