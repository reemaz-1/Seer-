"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const {preflightStoredOrder} = require('../lib/trusted_price_preflight');
const {inspectPayment} = require('../lib/payment_core');
const catalog = {byOption:{activation:70,replace:250,petrol91:50,petrol95:55,airInflate:40,
 patch:60,spareChange:70,newTire:200,regular:150,hydraulic:250,
 washExterior:30,washInterior:30,washFull:50,washExteriorLarge:35,
 washInteriorLarge:35,washFullLarge:60},towingPerKm:3};
const vehicle={bodyType:'standard'};
const order={customerId:'uid123',vehicleId:'car_123',serviceCategoryId:'battery',
 serviceOptionId:'activation',price:70};
test('valid canonical price matches trusted catalog',()=> {
 assert.equal(preflightStoredOrder({order,vehicle,catalog}).amountHalalas,7000);
});
test('reject client-inflated/discounted price',()=> {
 assert.throws(()=>preflightStoredOrder({order:{...order,price:1},vehicle,catalog}),
 /SAVED_PRICE_DIFFERS_FROM_CATALOG/);
});
test('reject legacy and free wash without ledger',()=> {
 assert.throws(()=>preflightStoredOrder({order:{...order,finalPrice:70},vehicle,catalog}),
 /LEGACY_OR_MIXED_ORDER_REQUIRES_REVIEW/);
 assert.throws(()=>preflightStoredOrder({order:{...order,usedFreeWash:true},vehicle,catalog}),
 /FREE_WASH_LEDGER_REQUIRED/);
});
test('verify payment identifiers, amount and ownership fingerprint',()=> {
 const state={paymentId:'pid',orderId:'orderA',customerId:'uid123',amount:7000};
 const receipt={id:'pid',status:'paid',amount:7000,currency:'SAR',description:'SEER order orderA',
 metadata:{order_id:'orderA',customer_id:'uid123'}};
 assert.equal(inspectPayment(receipt,state),'paid');
 assert.equal(inspectPayment({...receipt,amount:1},state),'mismatch');
 assert.equal(inspectPayment({...receipt,metadata:{...receipt.metadata,customer_id:'hacker'}},state),'mismatch');
 assert.equal(inspectPayment({...receipt,status:'failed'},state),'failed');
});
