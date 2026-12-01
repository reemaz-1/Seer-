const test = require('node:test');
const assert = require('node:assert/strict');
const { priceToHalalas, isUuidV4, inspectPayment, maskCard } = require('./payment_core');
const state = { paymentId: '11111111-1111-4111-8111-111111111111', orderId: 'order1', customerId: 'uid1', amount: 5000 };
const paid = { id: state.paymentId, amount: 5000, currency: 'SAR', status: 'paid', description: 'SEER order order1', metadata: { order_id:'order1', customer_id:'uid1' }, refunded:0 };
test('exact SAR to halalas and reject imprecise prices', () => {
  assert.equal(priceToHalalas(50), 5000);
  assert.equal(priceToHalalas(10.25), 1025);
  assert.throws(() => priceToHalalas(-3));
  assert.throws(() => priceToHalalas(1.234));
});
test('reject wrong payment identifiers', () => {
  assert.equal(isUuidV4(state.paymentId), true);
  assert.equal(isUuidV4('invalid-id'), false);
});
test('accept only a paid matching order and amount', () => {
  assert.equal(inspectPayment(paid, state), 'paid');
  assert.equal(inspectPayment({...paid, amount:5100}, state), 'mismatch');
  assert.equal(inspectPayment({...paid, metadata:{order_id:'another', customer_id:'uid1'}}, state), 'mismatch');
  assert.equal(inspectPayment({...paid, refunded:100}, state), 'mismatch');
  assert.equal(inspectPayment({...paid, status:'initiated'}, state), 'pending');
  assert.equal(inspectPayment({...paid, status:'failed'}, state), 'failed');
});
test('card metadata is masked and validated', () => {
  assert.deepEqual(maskCard({brand:'visa',last_four:'1111',month:'12',year:'2030'}), {brand:'visa',lastFour:'1111',expiryMonth:'12',expiryYear:'2030'});
  assert.throws(() => maskCard({last_four:'4111111111111111'}));
});
