"use strict";

const { priceToHalalas } = require('./payment_core');

// Canonical field for new orders; read-only legacy fallback for historical ones.
// Never accept price or amount from a payment request body.
function orderAmountHalalas(data) {
  if (!data || typeof data !== 'object') throw new Error('INVALID_PRICE');
  if (Object.prototype.hasOwnProperty.call(data, 'price')) {
    if (Object.prototype.hasOwnProperty.call(data, 'estimatedPrice') ||
        Object.prototype.hasOwnProperty.call(data, 'finalPrice')) {
      throw new Error('MULTIPLE_PRICE_FIELDS');
    }
    return priceToHalalas(data.price);
  }
  if (!Object.prototype.hasOwnProperty.call(data, 'finalPrice') ||
      !Object.prototype.hasOwnProperty.call(data, 'estimatedPrice') ||
      data.finalPrice !== data.estimatedPrice) {
    throw new Error('PRICE_MISMATCH');
  }
  return priceToHalalas(data.finalPrice);
}

module.exports = { orderAmountHalalas };
