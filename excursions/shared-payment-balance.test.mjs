import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeVerifiedPayments as sum,previewVerifiedReceipt as preview} from './shared-payment-balance.mjs';
const receipt=(method,reference,purpose,amountCents)=>({method,reference,purpose,amountCents,verified:true});
const terms={fareCents:12000,reservationRequiredCents:6000,receipts:[receipt('square','a','reservation',6000)]};
test('reservation credit and mixed tender with separate tip',()=>{const s=sum({...terms,receipts:[...terms.receipts,receipt('cash','b','fare',6000),receipt('cash','c','tip',2000)]});assert.equal(s.balanceCents,0);assert.equal(s.tipCents,2000);assert.equal(s.totalCollectedCents,14000);assert.equal(s.reservationOutstandingCents,0)});
test('optional reservation and partial payment',()=>{const s=preview({fareCents:3500},receipt('venmo','a','fare',1000));assert.equal(s.balanceCents,2500);assert.equal(s.reservationOutstandingCents,0)});
test('reject duplicate, unverified, excessive and invalid amounts',()=>{assert.throws(()=>preview(terms,terms.receipts[0]));assert.throws(()=>preview(terms,{...receipt('cash','b','fare',100),verified:false}));assert.throws(()=>preview(terms,receipt('cash','b','fare',6001)));assert.throws(()=>preview(terms,receipt('cash_app','b','reservation',1)));assert.throws(()=>preview(terms,receipt('cash','b','fare',0.5)))});
test('fare reductions expose overpayment',()=>{assert.equal(sum({...terms,fareCents:5000,reservationRequiredCents:0}).overpaymentCents,1000)});
