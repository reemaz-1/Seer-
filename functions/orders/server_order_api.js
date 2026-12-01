'use strict';

// SEER Stage 6: local-only server-priced order creation. Never deploy this
// endpoint without a separate production security/App Check review.
const admin = require('firebase-admin');
const {onRequest} = require('firebase-functions/v2/https');
const {FieldValue, Timestamp, GeoPoint} = require('firebase-admin/firestore');
const {normalizeIntent, buildOrder, intentHash, OrderCreationError} = require('./server_order_core');
const {availableFreeWashes} = require('../payments/price_policy');
if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();

class ApiError extends Error {
  constructor(status, code) {super(code); this.status = status; this.code = code;}
}
const fail = (status, code) => {throw new ApiError(status, code);};
function emulatorOnly() {
  if (process.env.GCLOUD_PROJECT !== 'demo-seer' ||
      process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') {
    fail(503, 'LOCAL_EMULATOR_ONLY');
  }
}
async function authUid(req) {
  const m = /^Bearer (\S+)$/i.exec(req.get('authorization') || '');
  if (!m) fail(401, 'LOGIN_REQUIRED');
  try {
    const decoded = await admin.auth().verifyIdToken(m[1]);
    if (decoded.uid) return decoded.uid;
  } catch (_) { /* No tokens in logs. */ }
  fail(401, 'LOGIN_REQUIRED');
}
function statusFor(e) {
  if (e instanceof ApiError) return e.status;
  if (['NO_NEARBY_PROVIDERS', 'OWNED_VEHICLE_MISSING', 'CUSTOMER_NOT_FOUND',
      'INVALID_CATALOG', 'PRICE_CATALOG_MISSING', 'PRICE_CATALOG_INCOMPLETE',
      'VEHICLE_SIZE_REQUIRED', 'TOO_MANY_PROVIDERS', 'FREE_WASH_NOT_EARNED',
      'REWARD_HISTORY_TOO_LARGE', 'FREE_WASH_ONLY'].includes(e?.code)) return 409;
  if (e instanceof OrderCreationError) return 400;
  return 500;
}
function result(ref, order, alreadyCreated) {
  return {orderId: ref.id, price: order.price,
    candidateProviderIds: order.candidateProviderIds, alreadyCreated};
}
function verifyExisting(existing, uid, hash) {
  if (existing.customerId !== uid || existing.requestHash !== hash) {
    fail(409, 'REQUEST_ID_CONFLICT');
  }
}
function fireDoc(prepared, intent) {
  const {scheduledAtMs, expiresAtMs, ...fields} = prepared;
  return {
    ...fields,
    pickupLocation: new GeoPoint(intent.pickup.latitude, intent.pickup.longitude),
    dropoffLocation: intent.dropoff ?
      new GeoPoint(intent.dropoff.latitude, intent.dropoff.longitude) : null,
    createdAt: FieldValue.serverTimestamp(),
    ...(scheduledAtMs !== undefined ? {scheduledAt:Timestamp.fromMillis(scheduledAtMs)} : {}),
    ...(expiresAtMs !== undefined ? {expiresAt:Timestamp.fromMillis(expiresAtMs)} : {}),
  };
}
function rewardCounts(orderDocs, complaintDocs) {
  // The current UI loyalty policy is 5 completed non-free services per free wash;
  // previously used free washes count until cancelled, rejected or auto-cancelled.
  // Admin-granted compensations are accepted only on resolved complaints.
  let completedEligible = 0;
  let used = 0;
  for (const row of orderDocs) {
    const d = row.data();
    if (d.usedFreeWash === true) {
      if (!['cancelled','rejected','autoCancelled'].includes(d.status)) used++;
    } else if (d.status === 'completed') {
      completedEligible++;
    }
  }
  let compensations = 0;
  for (const row of complaintDocs) {
    const d = row.data();
    if (d.complainantType === 'customer' && d.status === 'resolved' &&
        d.freeWashGranted === true) compensations++;
  }
  return {completedEligible, used, compensations};
}
async function createOne({uid, intent, customer, vehicle, catalog, providers, nowMs, ref, hash}) {
  const input = {uid, intent, customer, vehicle, catalog, providers, nowMs};
  if (!intent.freeWashRequested) {
    const doc = fireDoc(buildOrder(input), intent);
    try {
      await ref.create(doc);
      return {http:201, body:result(ref, doc, false)};
    } catch (error) {
      const existing = await ref.get();
      if (!existing.exists) throw error;
      verifyExisting(existing.data(), uid, hash);
      return {http:200, body:result(ref, existing.data(), true)};
    }
  }

  // Reserve an earned free wash *inside the same Firestore transaction* that
  // creates the new order. The per-customer mutex is written by every redemption,
  // serializing competing requests. Previously used free orders are included in
  // the count, while cancelled/rejected/expired ones release entitlement through
  // their existing status (no client-writable reward counter to forge).
  const mutexRef = db.collection('customers').doc(uid).collection('loyaltyState').doc('washes');
  const claimRef = db.collection('customers').doc(uid).collection('freeWashClaims').doc(ref.id);
  const ordersQuery = db.collection('orders').where('customerId', '==', uid).limit(1001);
  const complaintsQuery = db.collection('complaints').where('complainantId', '==', uid).limit(1001);
  return db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (existing.exists) {
      verifyExisting(existing.data(), uid, hash);
      return {http:200, body:result(ref, existing.data(), true)};
    }
    const lock = await tx.get(mutexRef);
    const orderHistory = await tx.get(ordersQuery);
    const complaints = await tx.get(complaintsQuery);
    if (orderHistory.size > 1000 || complaints.size > 1000) {
      fail(409, 'REWARD_HISTORY_TOO_LARGE'); // fail closed, no silent truncation
    }
    const available = availableFreeWashes(rewardCounts(orderHistory.docs, complaints.docs));
    if (available < 1) fail(409, 'FREE_WASH_NOT_EARNED');
    const doc = fireDoc(buildOrder({...input, verifiedFreeWash:true}), intent);
    tx.create(ref, doc);
    tx.create(claimRef, {orderId:ref.id, customerId:uid,
      rewardType:'freeWash', createdAt:FieldValue.serverTimestamp()});
    tx.set(mutexRef, {revision:(lock.data()?.revision || 0) + 1,
      lastOrderId:ref.id, updatedAt:FieldValue.serverTimestamp()}, {merge:true});
    return {http:201, body:result(ref, doc, false)};
  });
}

exports.seerCreateOrderApi = onRequest({cors:false,maxInstances:10}, async (req, res) => {
  res.set('cache-control', 'no-store');
  try {
    emulatorOnly();
    if (req.method !== 'POST') fail(405, 'POST_REQUIRED');
    if (!req.is('application/json')) fail(415, 'JSON_REQUIRED');
    if (Number(req.get('content-length') || 0) > 4096) fail(413, 'REQUEST_TOO_LARGE');
    const uid = await authUid(req);
    const nowMs = Date.now();
    const intent = normalizeIntent(req.body || {}, nowMs);
    const ref = db.collection('orders').doc(intent.requestId);
    const hash = intentHash(uid, intent);
    const old = await ref.get();
    if (old.exists) {
      verifyExisting(old.data(), uid, hash);
      return res.status(200).json(result(ref, old.data(), true));
    }
    const [customerSnap,vehicleSnap,catalogSnap,providerSnap] = await Promise.all([
      db.collection('customers').doc(uid).get(),
      db.collection('customers').doc(uid).collection('vehicles').doc(intent.vehicleId).get(),
      db.collection('lookup_data').doc('service_prices').get(),
      db.collection('providers').where('status','==','approved').get(),
    ]);
    if (!customerSnap.exists) fail(409,'CUSTOMER_NOT_FOUND');
    if (!vehicleSnap.exists) fail(409,'OWNED_VEHICLE_MISSING');
    if (!catalogSnap.exists) fail(409,'PRICE_CATALOG_MISSING');
    const created = await createOne({uid, intent, customer:customerSnap.data(),
      vehicle:vehicleSnap.data(), catalog:catalogSnap.data(),
      providers:providerSnap.docs.map(d=>({id:d.id,data:d.data()})), nowMs, ref, hash});
    return res.status(created.http).json(created.body);
  } catch (e) {
    const status = statusFor(e);
    return res.status(status).json({error:e instanceof ApiError || e instanceof OrderCreationError ?
      e.code : status === 409 && typeof e?.code === 'string' ? e.code :
        'ORDER_CREATION_TEMPORARILY_UNAVAILABLE'});
  }
});

// Pure functions exported only for isolated Node tests (no SDK invocation).
exports._test = {rewardCounts};
