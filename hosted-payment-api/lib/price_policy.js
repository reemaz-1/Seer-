'use strict';

// Pure, testable pricing rules for SEER. NOT wired to payment, Firestore or live orders.
// A backend must source `catalog`, GPS, `sizeId` and `freeWashVerified` from trusted
// records; NEVER accept these parameters as proof from an HTTP request body.

const CATEGORY_OPTIONS = Object.freeze({
  battery: ['activation', 'replace'],
  fuel: ['petrol91', 'petrol95'],
  tires: ['airInflate', 'patch', 'spareChange', 'newTire'],
  towing: ['regular', 'hydraulic'],
  carwash: ['washExterior', 'washInterior', 'washFull'],
});

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function toHalalas(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) fail('INVALID_PRICE');
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 0.00001) fail('INVALID_PRICE');
  return rounded;
}

function requiredOptionKeys() {
  return [
    ...Object.values(CATEGORY_OPTIONS).flat(),
    'washExteriorLarge', 'washInteriorLarge', 'washFullLarge',
  ];
}

function validateCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object' ||
      !catalog.byOption || typeof catalog.byOption !== 'object') fail('PRICE_CATALOG_MISSING');
  for (const id of requiredOptionKeys()) {
    if (!Object.prototype.hasOwnProperty.call(catalog.byOption, id)) fail('PRICE_CATALOG_INCOMPLETE');
    toHalalas(catalog.byOption[id]);
  }
  toHalalas(catalog.towingPerKm);
  return true;
}

// Inputs for planned server-side quote computation; `freeWashVerified` must
// come from a transactional, server-owned reward entitlement check.
function quoteService({categoryId, optionId, sizeId, distanceKm, freeWashVerified = false}, catalog) {
  validateCatalog(catalog);
  if (!CATEGORY_OPTIONS[categoryId]?.includes(optionId)) fail('INVALID_SERVICE_OPTION');
  if (freeWashVerified) {
    if (categoryId !== 'carwash') fail('FREE_WASH_ONLY');
    return {amountHalalas: 0, isFree: true};
  }
  if (categoryId === 'carwash' && !['standard', 'large'].includes(sizeId)) {
    fail('VEHICLE_SIZE_REQUIRED');
  }
  const key = categoryId === 'carwash' && sizeId === 'large' ? `${optionId}Large` : optionId;
  let halalas = toHalalas(catalog.byOption[key]);
  if (categoryId === 'towing') {
    if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) ||
        distanceKm < 0 || distanceKm > 1500) fail('TRUSTED_DISTANCE_REQUIRED');
    // Match customer/lib/controllers/order_draft_controller.dart:
    // distanceFee = (distanceKm * towingPerKm).round() in whole riyals.
    halalas += Math.round(distanceKm * catalog.towingPerKm) * 100;
  }
  return {amountHalalas: halalas, isFree: false};
}

// Reward arithmetic mirrors LoyaltyController.progressFrom but the backend
// must separately count eligible, immutable orders and approved complaints.
function availableFreeWashes({completedEligible = 0, compensations = 0, used = 0}) {
  for (const val of [completedEligible, compensations, used]) {
    if (!Number.isSafeInteger(val) || val < 0) fail('INVALID_REWARD_COUNTS');
  }
  return Math.max(0, Math.floor(completedEligible / 5) + compensations - used);
}

module.exports = {
  CATEGORY_OPTIONS, requiredOptionKeys, validateCatalog,
  toHalalas, quoteService, availableFreeWashes,
};
