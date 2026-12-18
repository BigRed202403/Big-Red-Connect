import test from 'node:test';
import assert from 'node:assert/strict';
import {driverPaymentModel} from './driver-payment-card.mjs';
const v={bookingId:'a',revision:3,rideKind:'standard',rideStatus:'completed',paymentMethod:'square',status:'balance_due',reviewRequired:false,recordedOutstandingCents:1500,recordedReceiptsCents:0};
test('driver can verify Square or record actual alternate tender only on eligible completed ride',()=>{
 assert.equal(driverPaymentModel(v).action,'verify_square');
 for(const paymentMethod of ['cash','cash_app','venmo'])assert.equal(driverPaymentModel({...v,paymentMethod}).action,'record_received');
 assert.equal(driverPaymentModel({...v,rideKind:'excursion',rideStatus:'awaiting_balance'}).action,'verify_square');
});
test('uncertain, paid, refund and unknown states never offer collection',()=>{
 for(const changes of [{reviewRequired:true},{reviewRequired:undefined},{status:'review_required'},{status:'paid'},{status:'refund_pending'},{status:'unknown'},{rideStatus:'active'},{recordedOutstandingCents:0},{paymentMethod:'unknown'}])assert.equal(driverPaymentModel({...v,...changes}).action,null);
});
test('driver display preserves exact cents and revision without provider identifiers',()=>{
 const m=driverPaymentModel({...v,recordedOutstandingCents:1525,privateReference:'secret'});
 assert.equal(m.balance,'$15.25');assert.equal(m.revision,3);assert.equal(JSON.stringify(m).includes('secret'),false);
});
