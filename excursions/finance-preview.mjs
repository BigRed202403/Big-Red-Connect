import {createFinanceModeController} from './admin-finance-host.mjs';
const defaults={revision:1,rideStatus:'completed',paymentMethod:'square',reviewRequired:false,issues:[],recordedReceiptsCents:0,recordedRefundsCents:0,refundDueCents:0,recordedOutstandingCents:0,reservationDueCents:0,unappliedVerifiedCents:0};
const items=[
 {...defaults,bookingId:'DEMO-001',rideKind:'excursion',status:'paid',finalFareCents:12000,recordedReceiptsCents:12000},
 {...defaults,bookingId:'DEMO-002',rideKind:'standard',status:'paid',paymentMethod:'cash',finalFareCents:2000,recordedReceiptsCents:2000},
 {...defaults,bookingId:'DEMO-003',rideKind:'standard',status:'balance_due',paymentMethod:'venmo',finalFareCents:3500,recordedOutstandingCents:3500},
 {...defaults,bookingId:'DEMO-004',rideKind:'excursion',rideStatus:'cancelled',status:'refund_pending',finalFareCents:null,recordedReceiptsCents:6000,refundDueCents:6000},
 {...defaults,bookingId:'DEMO-005',rideKind:'standard',status:'review_required',reviewRequired:true,issues:['square_balance_unapplied'],finalFareCents:1500,recordedOutstandingCents:1500,unappliedVerifiedCents:1500}
];
const pageTotals={reviewCount:items.filter(x=>x.reviewRequired).length};
for(const key of ['recordedReceiptsCents','recordedRefundsCents','refundDueCents','recordedOutstandingCents','reservationDueCents','unappliedVerifiedCents'])pageTotals[key]=items.reduce((n,x)=>n+x[key],0);
const host=createFinanceModeController(document.getElementById('finance'),{enabled:true,loadPage:async()=>({items,pageTotals,nextCursor:null})});
function mode(value){
 host.setMode(value);document.getElementById('driverPreview').hidden=value!=='driver';
 for(const id of ['driver','admin'])document.getElementById(id).setAttribute('aria-pressed',String(id===value));
}
for(const id of ['driver','admin'])document.getElementById(id).addEventListener('click',()=>mode(id));
mode('admin');
