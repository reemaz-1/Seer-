'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {preflightStoredOrder, preflightWithFirestore, directDistanceKm} = require('./trusted_price_preflight');

// TEST EXAMPLES ONLY. No prices in this file are SEER-approved tariffs.
const catalog = {
  byOption: {
    activation:70, replace:250, petrol91:50, petrol95:55,
    airInflate:40, patch:60, spareChange:70, newTire:200,
    regular:150, hydraulic:250, washExterior:30, washInterior:30,
    washFull:50, washExteriorLarge:35, washInteriorLarge:35, washFullLarge:60,
  }, towingPerKm:3,
};
const point = (latitude, longitude) => ({latitude, longitude});
const order = (overrides={}) => ({customerId:'user123',vehicleId:'car123',serviceCategoryId:'battery',
  serviceOptionId:'activation',price:70, ...overrides});
const vehicle = {bodyType:'standard'};
const valid = overrides => preflightStoredOrder({order:order(overrides),vehicle,catalog});

test('valid new stored order matches catalogue tariff',()=>{
  assert.equal(valid().amountHalalas,7000);
});
test('altered client-side price is detected',()=>{
  assert.throws(()=>valid({price:1}),{code:'SAVED_PRICE_DIFFERS_FROM_CATALOG'});
});
test('legacy and conflicting amounts require separate migration review',()=>{
  assert.throws(()=>valid({price:70,finalPrice:70}),{code:'LEGACY_OR_MIXED_ORDER_REQUIRES_REVIEW'});
  const older=order();delete older.price;older.finalPrice=70;
  assert.throws(()=>preflightStoredOrder({order:older,vehicle,catalog}),{code:'LEGACY_OR_MIXED_ORDER_REQUIRES_REVIEW'});
});
test('zero and malformed paid prices are never accepted',()=>{
  assert.throws(()=>valid({price:0}),{code:'INVALID_STORED_PRICE'});
  assert.throws(()=>valid({price:'70'}),{code:'INVALID_STORED_PRICE'});
});
test('free washes are blocked until transactional loyalty ledger exists',()=>{
  assert.throws(()=>valid({serviceCategoryId:'carwash',serviceOptionId:'washFull',price:0,usedFreeWash:true}),{code:'FREE_WASH_LEDGER_REQUIRED'});
});
test('car wash amount depends on OWNED vehicle size',()=>{
  assert.equal(preflightStoredOrder({order:order({serviceCategoryId:'carwash',serviceOptionId:'washFull',price:60}),vehicle:{bodyType:'large'},catalog}).amountHalalas,6000);
  assert.throws(()=>preflightStoredOrder({order:order({serviceCategoryId:'carwash',serviceOptionId:'washFull',price:50}),vehicle:{},catalog}),{code:'TRUSTED_VEHICLE_SIZE_REQUIRED'});
});
test('towing uses recomputed distance and rejects invalid geolocation',()=>{
  const origin=point(24,46),dest=point(24.1,46.1);
  const dist=directDistanceKm(origin,dest);
  const price=150+Math.round(dist*3);
  assert.equal(valid({serviceCategoryId:'towing',serviceOptionId:'regular',price,pickupLocation:origin,dropoffLocation:dest}).amountHalalas,price*100);
  assert.throws(()=>valid({serviceCategoryId:'towing',serviceOptionId:'regular',price:150,pickupLocation:point(200,46),dropoffLocation:dest}),{code:'INVALID_LOCATION'});
});
test('catalogue cannot be partial',()=>{
  const bad={...catalog,byOption:{activation:70}};
  assert.throws(()=>preflightStoredOrder({order:order(),vehicle,catalog:bad}),{code:'PRICE_CATALOG_INCOMPLETE'});
});
function mockDb({catalogExists=true,vehicleExists=true,ownedVehicle={bodyType:'standard'}}={}){
  return {collection:(collection)=>({doc:(id)=>({
    get:async()=>collection==='lookup_data'
      ? {exists:catalogExists,data:()=>catalog}
      : {exists:vehicleExists,data:()=>ownedVehicle},
    collection:()=>({doc:()=>({get:async()=>({exists:vehicleExists,data:()=>ownedVehicle})})}),
  })})};
}
test('Firestore helper reads trusted catalogue and owned vehicle',async()=>{
  assert.equal((await preflightWithFirestore({db:mockDb(),uid:'user123',order:order()})).amountHalalas,7000);
});
test('Firestore helper rejects impersonation and missing catalogue/vehicle',async()=>{
  await assert.rejects(preflightWithFirestore({db:mockDb(),uid:'another',order:order()}),{code:'CUSTOMER_MISMATCH'});
  await assert.rejects(preflightWithFirestore({db:mockDb({catalogExists:false}),uid:'user123',order:order()}),{code:'APPROVED_PRICE_CATALOG_MISSING'});
  await assert.rejects(preflightWithFirestore({db:mockDb({vehicleExists:false}),uid:'user123',order:order()}),{code:'OWNED_VEHICLE_MISSING'});
});
