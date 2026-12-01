"use strict";

// Pure functions; do not import Firebase so they can be tested without cloud access.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function priceToHalalas(price) {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    throw new Error('INVALID_PRICE');
  }
  const value = Math.round(price * 100);
  if (value <= 0 || !Number.isSafeInteger(value) || Math.abs(price * 100 - value) > 0.00001) {
    throw new Error('INVALID_PRICE');
  }
  return value;
}

function isUuidV4(value) { return typeof value === 'string' && UUID_V4.test(value); }
function isPaid(status) { return status === 'paid' || status === 'captured'; }
function isTerminalFailure(status) { return ['failed', 'voided'].includes(status); }

function inspectPayment(payment, state) {
  if (!payment || payment.id !== state.paymentId ||
      payment.amount !== state.amount || payment.currency !== 'SAR' ||
      payment.description !== `SEER order ${state.orderId}` ||
      payment.metadata?.order_id !== state.orderId ||
      payment.metadata?.customer_id !== state.customerId) {
    return 'mismatch';
  }
  if (Number(payment.refunded || 0) > 0 || payment.status === 'refunded') return 'mismatch';
  if (isPaid(payment.status)) return 'paid';
  if (isTerminalFailure(payment.status)) return 'failed';
  return 'pending';
}

function maskCard(tokenRecord) {
  const lastFour = String(tokenRecord.last_four || '');
  if (!/^\d{4}$/.test(lastFour)) throw new Error('INVALID_CARD_METADATA');
  return {
    brand: String(tokenRecord.brand || 'card').slice(0, 20),
    lastFour,
    expiryMonth: String(tokenRecord.month || '').slice(0, 2),
    expiryYear: String(tokenRecord.year || '').slice(0, 4)
  };
}

module.exports = { priceToHalalas, isUuidV4, isPaid, isTerminalFailure, inspectPayment, maskCard };
