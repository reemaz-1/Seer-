'use strict';

// INACTIVE until an audited, server-owned order-creation flow is implemented.
// This is a read-only price integrity check, NOT a customer price/loyalty authority.
const {quoteService, validateCatalog, toHalalas} = require('./price_policy');

class PreflightError extends Error {
  constructor(code) { super(code); this.name = 'PreflightError'; this.code = code; }
}
function fail(code) { throw new PreflightError(code); }
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,140}$/.test(value);

function coordinates(location) {
  if (!location || typeof location !== 'object') fail('LOCATION_REQUIRED');
  const {latitude, longitude} = location;
  if (typeof latitude !== 'number' || typeof longitude !== 'number' ||
      !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    fail('INVALID_LOCATION');
  }
  return [latitude, longitude];
}

// Matches the *straight-line* distance the current customer app uses.
// It is NOT a verified road-route distance or proof of a physical location.
function directDistanceKm(from, to) {
  const [lat1, lon1] = coordinates(from);
  const [lat2, lon2] = coordinates(to);
  const rad = n => n * Math.PI / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

// NOT an approval of a free-wash claim: awards need an atomic server ledger.
// Fail closed for freebies until that ledger exists. Never read useFreeWash as proof.
function preflightStoredOrder({order, vehicle, catalog}) {
  if (!order || typeof order !== 'object') fail('ORDER_REQUIRED');
  if (!vehicle || typeof vehicle !== 'object') fail('OWNED_VEHICLE_REQUIRED');
  if (order.usedFreeWash === true) fail('FREE_WASH_LEDGER_REQUIRED');
  if (!Object.hasOwn(order, 'price') ||
      Object.hasOwn(order, 'estimatedPrice') || Object.hasOwn(order, 'finalPrice')) {
    fail('LEGACY_OR_MIXED_ORDER_REQUIRES_REVIEW');
  }
  // Do not accidentally authorize zero-cost paid checkout.
  if (typeof order.price !== 'number' || !Number.isFinite(order.price) || order.price <= 0) {
    fail('INVALID_STORED_PRICE');
  }
  if (!validId(order.vehicleId) || !validId(order.serviceOptionId)) fail('INVALID_ORDER_DATA');
  if (order.serviceCategoryId === 'carwash' && !['standard', 'large'].includes(vehicle.bodyType)) {
    fail('TRUSTED_VEHICLE_SIZE_REQUIRED');
  }
  validateCatalog(catalog); // Requires the *complete* authoritative price list.
  let distanceKm;
  if (order.serviceCategoryId === 'towing') {
    distanceKm = directDistanceKm(order.pickupLocation, order.dropoffLocation);
  }
  let quote;
  try {
    quote = quoteService({
      categoryId: order.serviceCategoryId, optionId: order.serviceOptionId,
      sizeId: vehicle.bodyType, distanceKm, freeWashVerified: false,
    }, catalog);
  } catch (err) {
    fail(err.code || 'INVALID_QUOTE');
  }
  const savedHalalas = toHalalas(order.price);
  if (savedHalalas !== quote.amountHalalas) fail('SAVED_PRICE_DIFFERS_FROM_CATALOG');
  return {amountHalalas: quote.amountHalalas, isFree: false};
}

// READ-ONLY helper for later server integration. Takes an authenticated uid,
// not an arbitrary client-supplied customerId. Do not use with Admin SDK
// without checking the requesting user's verified auth token first.
async function preflightWithFirestore({db, uid, order}) {
  if (!db || !validId(uid) || !order || order.customerId !== uid) fail('CUSTOMER_MISMATCH');
  if (!validId(order.vehicleId)) fail('INVALID_VEHICLE_ID');
  const [catalogDoc, vehicleDoc] = await Promise.all([
    db.collection('lookup_data').doc('service_prices').get(),
    db.collection('customers').doc(uid).collection('vehicles').doc(order.vehicleId).get(),
  ]);
  if (!catalogDoc.exists) fail('APPROVED_PRICE_CATALOG_MISSING');
  if (!vehicleDoc.exists) fail('OWNED_VEHICLE_MISSING');
  return preflightStoredOrder({order, catalog: catalogDoc.data(), vehicle: vehicleDoc.data()});
}

module.exports = {PreflightError, coordinates, directDistanceKm,
  preflightStoredOrder, preflightWithFirestore};
