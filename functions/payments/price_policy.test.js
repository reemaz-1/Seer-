'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {quoteService, validateCatalog, availableFreeWashes, requiredOptionKeys} = require('./price_policy');

// TEST FIXTURE ONLY. These placeholders are NOT approved SEER prices.
const testCatalog = {
  byOption: {
    activation: 70, replace: 250,
    petrol91: 50, petrol95: 55,
    airInflate: 40, patch: 60, spareChange: 70, newTire: 200,
    regular: 150, hydraulic: 250,
    washExterior: 30, washInterior: 30, washFull: 50,
    washExteriorLarge: 35, washInteriorLarge: 35, washFullLarge: 60,
  },
  towingPerKm: 3,
};

test('catalog requires every known service option and towing rate', () => {
  assert.equal(requiredOptionKeys().length, 16);
  assert.equal(validateCatalog(testCatalog), true);
  assert.throws(() => validateCatalog(null), {code: 'PRICE_CATALOG_MISSING'});
  const incomplete = structuredClone(testCatalog);
  delete incomplete.byOption.washFullLarge;
  assert.throws(() => validateCatalog(incomplete), {code: 'PRICE_CATALOG_INCOMPLETE'});
});

test('battery, fuel and tire prices are derived from approved catalog fields', () => {
  assert.equal(quoteService({categoryId:'battery', optionId:'activation'}, testCatalog).amountHalalas, 7000);
  assert.equal(quoteService({categoryId:'fuel', optionId:'petrol95'}, testCatalog).amountHalalas, 5500);
  assert.equal(quoteService({categoryId:'tires', optionId:'patch'}, testCatalog).amountHalalas, 6000);
});

test('wash price differs by verified vehicle size', () => {
  assert.equal(quoteService({categoryId:'carwash', optionId:'washFull', sizeId:'standard'}, testCatalog).amountHalalas, 5000);
  assert.equal(quoteService({categoryId:'carwash', optionId:'washFull', sizeId:'large'}, testCatalog).amountHalalas, 6000);
  assert.throws(() => quoteService({categoryId:'carwash', optionId:'washFull'}, testCatalog), {code:'VEHICLE_SIZE_REQUIRED'});
});

test('towing adds server-verified distance fee rounded to whole riyals', () => {
  assert.equal(quoteService({categoryId:'towing', optionId:'regular', distanceKm:20.17}, testCatalog).amountHalalas, 21100);
  assert.throws(() => quoteService({categoryId:'towing', optionId:'regular'}, testCatalog), {code:'TRUSTED_DISTANCE_REQUIRED'});
});

test('only a verified wash reward can make a quote free', () => {
  assert.deepEqual(quoteService({categoryId:'carwash', optionId:'washExterior', sizeId:'standard', freeWashVerified:true}, testCatalog), {amountHalalas:0,isFree:true});
  assert.throws(() => quoteService({categoryId:'battery', optionId:'activation', freeWashVerified:true}, testCatalog), {code:'FREE_WASH_ONLY'});
});

test('wrong category-option pairs, zero and malformed prices fail', () => {
  assert.throws(() => quoteService({categoryId:'battery', optionId:'petrol91'}, testCatalog), {code:'INVALID_SERVICE_OPTION'});
  const invalid = structuredClone(testCatalog);
  invalid.byOption.replace = 0;
  assert.throws(() => validateCatalog(invalid), {code:'INVALID_PRICE'});
});

test('loyalty reward counts, no negative balance and invalid count rejection', () => {
  assert.equal(availableFreeWashes({completedEligible:9,compensations:1,used:1}),1);
  assert.equal(availableFreeWashes({completedEligible:4,compensations:0,used:1}),0);
  assert.throws(() => availableFreeWashes({completedEligible:-1}), {code:'INVALID_REWARD_COUNTS'});
});
