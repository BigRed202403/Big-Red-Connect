// Standard ride estimate parity with the existing reservation calculator.
// Only verified route facts may enter this function. The server determines OKC
// time and route classification; the rider's estimate is never price authority.
const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const localParts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'numeric',day:'numeric',weekday:'short',hour:'numeric',hourCycle:'h23'});
function localTime(ms){if(!Number.isSafeInteger(ms)||ms<0)throw Error('Invalid scheduled time');return Object.fromEntries(localParts.formatToParts(new Date(ms)).map(p=>[p.type,p.value]));}
export function standardRate({scheduledMs,airport,event}){
 if(typeof airport!=='boolean'||typeof event!=='boolean')throw Error('Verified venue classification required');
 const p=localTime(scheduledMs),month=Number(p.month),day=Number(p.day),hour=Number(p.hour),weekday=p.weekday;
 const holiday=(month===11&&weekday==='Thu'&&Math.floor((day-1)/7)+1===4)||(month===12&&[24,25,31].includes(day))||(month===1&&day===1);
 if(holiday)return {base:20,baseType:'holiday'};
 if(event)return {base:20,baseType:'event'};
 if(airport)return {base:20,baseType:'airport'};
 if(!['Sat','Sun'].includes(weekday)&&((hour>=5&&hour<9)||(hour>=15&&hour<19)))return {base:15,baseType:'rush'};
 return {base:10,baseType:'standard'};
}
export function standardQuote({scheduledMs,paymentMethod,route}={}){
 if(!['card','cash'].includes(paymentMethod)||route?.verified!==true||route.origin!=='HQ'||!['passengerMiles','passengerMinutes','pickupDistanceMiles','positioningMiles','positioningMinutes','returnMiles','returnMinutes'].every(k=>num(route[k]))||route.passengerMinutes<=0)throw Error('Verified scheduled route required');
 const {base,baseType}=standardRate({scheduledMs,airport:route.airport,event:route.event});
 const miles=Math.round(route.passengerMiles),minutes=Math.round(route.passengerMinutes);
 const travelFee=miles>20?0:route.pickupDistanceMiles>15?20:route.pickupDistanceMiles>10?10:0;
 const mileage=Math.max(0,Math.min(10,miles-10))*1.25+Math.max(0,miles-20);
 const normal=base+mileage+travelFee;
 const emptyMiles=route.positioningMiles+route.returnMiles,emptyMinutes=route.positioningMinutes+route.returnMinutes;
 const extendedTrip=route.passengerMiles>60||route.passengerMinutes>75||(route.passengerMiles>20&&emptyMiles>40);
 const extended=Math.round(Math.max(normal+emptyMiles*.35,(emptyMinutes+route.passengerMinutes)/60*40)/5)*5;
 const beforePayment=extendedTrip?extended:normal;
 // Preserve the current standard ride-request estimate display, not a new
 // Square settlement policy. The driver must confirm the actual fare.
 const estimate=paymentMethod==='card'?beforePayment+beforePayment*.033+beforePayment*.024:beforePayment;
 const estimateCents=Math.round(estimate*100);
 if(!Number.isSafeInteger(estimateCents))throw Error('Invalid standard estimate');
 return {verified:true,estimateCents,travelFeeCents:travelFee*100,miles,minutes,extendedTrip,baseType,positioningMinutes:Math.ceil(route.positioningMinutes),verifiedPoints:route.verifiedPoints};
}
export function createStandardQuoteResolver({resolveRoute}={}){
 if(typeof resolveRoute!=='function')throw Error('Trusted route resolution required');
 return async({draft,owner,now})=>{
  const scheduledMs=Date.parse(draft?.scheduledFor);
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(scheduledMs)||scheduledMs<=now)throw Error('Future reservation required');
  const route=await resolveRoute({pickup:draft.pickup,dropoff:draft.dropoff,stops:draft.stops,scheduledMs,planBy:draft.planBy,owner,origin:'HQ'});
  return standardQuote({scheduledMs,paymentMethod:draft.paymentMethod,route});
 };
}
