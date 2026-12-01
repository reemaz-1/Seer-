"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderAmountHalalas } = require('./order_amount');

test('new orders use one saved price', () => {
  assert.equal(orderAmountHalalas({ price: 210 }), 21000);
  assert.equal(orderAmountHalalas({ price: 70.50 }), 7050);
});
test('existing completed orders remain compatible', () => {
  assert.equal(orderAmountHalalas({ estimatedPrice: 50, finalPrice: 50 }), 5000);
});
test('reject conflicting or unreliable amounts', () => {
  const bad = [
    { price: 5, finalPrice: 5 },
    { price: 50, estimatedPrice: 50 },
    { estimatedPrice: 10, finalPrice: 15 },
    { finalPrice: 50 },
    { price: 0 },
    { price: -1 },
    { price: 1.005 },
    { price: '50' },
  ];
  for (const record of bad) {
    assert.throws(() => orderAmountHalalas(record));
  }
});
