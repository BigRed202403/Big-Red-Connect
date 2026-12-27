import {normalizeRiderPhone} from './verified-phone-login.mjs';
const active=new Set(['ACCEPTED','ENROUTE','ARRIVED','PICKED_UP']);
const terminal=new Set(['COMPLETED','CANCELLED','DECLINED']);
const known=new Set([...active,...terminal,'REQUESTED']);
const rider=x=>typeof x==='string'&&/^rider-[A-Za-z0-9_-]{1,122}$/.test(x);
// Return true for protected, false for verified absence, null for uncertainty.
// Read only existing canonical tables; do not expose booking or rider records.
export function protectedSmsReservation(sql,phone,riderId){
 if(normalizeRiderPhone(phone)!==phone||!(riderId===null||rider(riderId)))return null;
 try{
  // Bound scanning; fail closed if the data exceeds the inspection limit.
  const standards=sql.exec("SELECT record FROM standard_rider_records WHERE coalesce(json_extract(record,'$.status'),'') NOT IN ('COMPLETED','CANCELLED','DECLINED') LIMIT 501").toArray();
  if(standards.length>500)return null;
  for(const row of standards){
   const b=JSON.parse(row.record);
   if(!known.has(b?.status))return null;
   if(!active.has(b.status))continue;
   const p=normalizeRiderPhone(b.rider?.phone);
   if(riderId&&b.rider?.riderId===riderId)return true;
   if(!p)return null;
   if(p===phone)return true;
  }
  const excursions=sql.exec("SELECT b.record,o.rider_id FROM booking_state b LEFT JOIN booking_rider_owners o ON o.booking_id=b.id WHERE COALESCE(json_extract(b.record,'$.kind'),'excursion')<>'standard' AND json_extract(b.record,'$.status') IN ('confirmed','active') LIMIT 501").toArray();
  if(excursions.length>500)return null;
  for(const row of excursions){
   if(!rider(row.rider_id)||riderId===null)return null;
   if(row.rider_id===riderId)return true;
  }
  return false;
 }catch{return null}
}
