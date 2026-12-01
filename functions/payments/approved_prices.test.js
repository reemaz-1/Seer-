'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const catalog = require('./approved_prices.json');
const {validateCatalog, quoteService, requiredOptionKeys} = require('./price_policy');

function dartPrices(file) {
  const match = /const Map<String, num> kFallbackServicePrices = \{([\s\S]*?)\n\};/.exec(file);
  assert.ok(match, 'Expected Dart approved price map not found');
  const prices = {};
  const re = /'([^']+)'\s*:\s*(\d+(?:\.\d+)?)\s*,/g;
  for (const m of match[1].matchAll(re)) prices[m[1]] = Number(m[2]);
  const towing = /const num kFallbackTowingPerKm = (\d+(?:\.\d+)?);/.exec(file);
  assert.ok(towing, 'Dart towing rate not found');
  return {byOption: prices, towingPerKm: Number(towing[1])};
}

test('team-approved catalog exactly matches customer Dart prices and all service options', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../customer/lib/models/pricing_model.dart'), 'utf8');
  assert.deepEqual(catalog, dartPrices(source));
  assert.equal(validateCatalog(catalog), true);
  assert.deepEqual(Object.keys(catalog.byOption).sort(), requiredOptionKeys().sort());
});

test('approved pricing computes battery, fuel, size-based wash and towing consistently', () => {
  assert.equal(quoteService({categoryId:'battery',optionId:'activation'}, catalog).amountHalalas, 7000);
  assert.equal(quoteService({categoryId:'fuel',optionId:'petrol91'}, catalog).amountHalalas, 5000);
  assert.equal(quoteService({categoryId:'carwash',optionId:'washFull',sizeId:'large'}, catalog).amountHalalas, 6000);
  // 150 SAR base + 3km * 3 SAR/km = 159 SAR.
  assert.equal(quoteService({categoryId:'towing',optionId:'regular',distanceKm:3}, catalog).amountHalalas, 15900);
});
