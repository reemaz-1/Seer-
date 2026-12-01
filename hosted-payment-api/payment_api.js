"use strict";

// Sandbox-first SEER checkout. All financial state is server-owned.
// Hosted sandbox evaluation adapter. Requires verified Firebase Auth and
// a trusted catalog price check; NOT for real-money production payments.
// Test against actual SEER data and review rules/merchant settings before deploy.
const admin = require('firebase-admin');
const crypto = require('node:crypto');
const { inspectPayment } = require('./lib/payment_core');
const { preflightStoredOrder } = require('./lib/trusted_price_preflight');

// The HTTPS server initializes Firebase Admin with explicit credentials before loading this module.
const db = admin.firestore();
const { FieldValue } = require('firebase-admin/firestore');
const key = {value: () => process.env.MOYASAR_SECRET_KEY};
const paymentStates = db.collection('orderPaymentStates');
const paymentsUsed = db.collection('verifiedPayments');
const API_ROOT = 'https://api.moyasar.com/v1';

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
const fail = (status, code) => { throw new HttpError(status, code); };
const orderRef = id => db.collection('orders').doc(id);
const stateRef = id => paymentStates.doc(id);
const requiredOrderId = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,140}$/.test(value)) fail(400, 'INVALID_ORDER_ID');
  return value;
};
function mustBeSandbox() {
  // This package is deliberately test-only. Never silently use a live secret.
  if (typeof key.value() !== 'string' || !key.value().startsWith('sk_test_') || key.value().length < 18) fail(503, 'SANDBOX_KEY_REQUIRED');
}

async function authUser(req) {
  const match = /^Bearer (\S+)$/i.exec(req.get('authorization') || '');
  if (!match) fail(401, 'LOGIN_REQUIRED');
  let decoded;
  try { decoded = await admin.auth().verifyIdToken(match[1]); }
  catch (_) { fail(401, 'LOGIN_REQUIRED'); }
  if (!decoded.uid) fail(401, 'LOGIN_REQUIRED');
  return decoded.uid;
}

async function gateway(method, path, body) {
  mustBeSandbox();
  const auth = Buffer.from(key.value() + ':').toString('base64');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let res;
  try {
    res = await fetch(API_ROOT + path, {
      method,
      headers: { authorization: `Basic ${auth}`, accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (_) {
    fail(503, 'GATEWAY_UNAVAILABLE');
  } finally { clearTimeout(timer); }
  if (res.status === 404) return { notFound: true };
  if (res.status === 401 || res.status === 403) fail(503, 'PAYMENT_CONFIGURATION_ERROR');
  if (res.status >= 500) fail(503, 'GATEWAY_UNAVAILABLE');
  if (res.status === 204) return { ok: true };
  let data;
  try { data = await res.json(); } catch (_) { fail(503, 'GATEWAY_BAD_RESPONSE'); }
  if (!res.ok) {
    // No upstream body is logged or returned: may contain sensitive details.
    fail(res.status === 400 || res.status === 422 ? 409 : 503, 'GATEWAY_REJECTED');
  }
  return data;
}

async function ownedOrder(uid, id) {
  const snap = await orderRef(id).get();
  if (!snap.exists || snap.data().customerId !== uid) fail(404, 'ORDER_NOT_FOUND');
  return snap.data();
}

// Re-quote from the admin-controlled Firestore price catalog and the customer's
// saved vehicle. The order price is CLIENT-WRITABLE in existing Firestore rules;
// it MUST NEVER be accepted on its own. Reads occur inside each transaction.
async function trustedPayableHalalas(tx, uid, order) {
  if (order?.customerId !== uid || typeof order.vehicleId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,140}$/.test(order.vehicleId)) {
    fail(409, 'ORDER_CHANGED_REVIEW_REQUIRED');
  }
  const [catalogSnap, vehicleSnap] = await Promise.all([
    tx.get(db.collection('lookup_data').doc('service_prices')),
    tx.get(db.collection('customers').doc(uid).collection('vehicles').doc(order.vehicleId)),
  ]);
  if (!catalogSnap.exists || !vehicleSnap.exists) {
    fail(409, 'ORDER_CHANGED_REVIEW_REQUIRED');
  }
  try {
    return preflightStoredOrder({
      order, vehicle: vehicleSnap.data(), catalog: catalogSnap.data(),
    }).amountHalalas;
  } catch (_) {
    // Deliberately do not expose price catalog or order details in errors.
    fail(409, 'ORDER_CHANGED_REVIEW_REQUIRED');
  }
}

function publicState(s) {
  if (!s) return { status: 'not_started' };
  return {
    status: s.status, orderId: s.orderId, amount: s.amount, currency: 'SAR',
    paymentId: s.paymentId, method: s.method,
  };
}

// Copy only a minimal, verified payment flag to the shared order document.
// Providers can read their assigned order, but cannot read private payment
// sessions or receipts. Re-check both documents before backfilling old orders.
async function projectPaidOrder(uid, orderId) {
  await db.runTransaction(async tx => {
    const [stateSnap, orderSnap] = await Promise.all([
      tx.get(stateRef(orderId)), tx.get(orderRef(orderId)),
    ]);
    const state = stateSnap.data();
    const order = orderSnap.data();
    if (!state || !order || state.status !== 'paid' ||
        state.customerId !== uid || order.customerId !== uid ||
        order.status !== 'completed' || await trustedPayableHalalas(tx, uid, order) !== state.amount) {
      fail(409, 'ORDER_CHANGED_REVIEW_REQUIRED');
    }
    if (order.paymentStatus !== 'paid') {
      tx.update(orderRef(orderId), {
        paymentStatus: 'paid',
        paymentVerifiedAt: FieldValue.serverTimestamp(),
      });
    }
  });
}

async function refresh(uid, orderId) {
  await ownedOrder(uid, orderId);
  const snap = await stateRef(orderId).get();
  if (!snap.exists) return { status: 'not_started' };
  const state = snap.data();
  if (state.customerId !== uid) fail(403, 'NOT_ALLOWED');
  if (state.status === 'paid') {
    await projectPaidOrder(uid, orderId);
    return publicState(state);
  }
  if (state.status === 'needs_review') return publicState(state);

  const payment = await gateway('GET', `/payments/${encodeURIComponent(state.paymentId)}`);
  if (payment.notFound) {
    // This is only definitely safe when no payment was ever initiated. Keep
    // the SAME given_id for the first attempt; never silently allocate another.
    return publicState({ ...state, status: state.status === 'ready' ? 'ready' : 'pending' });
  }

  const verdict = inspectPayment(payment, state);
  if (verdict === 'mismatch') {
    await db.runTransaction(async tx => {
      const snapNow = await tx.get(stateRef(orderId));
      if (snapNow.exists && snapNow.data().paymentId === state.paymentId && snapNow.data().status !== 'paid') {
        tx.update(stateRef(orderId), { status: 'needs_review', updatedAt: FieldValue.serverTimestamp() });
      }
    });
    return publicState({ ...state, status: 'needs_review' });
  }
  if (verdict === 'paid') {
    await db.runTransaction(async tx => {
      const [fresh, order] = await Promise.all([tx.get(stateRef(orderId)), tx.get(orderRef(orderId))]);
      if (!fresh.exists || fresh.data().paymentId !== state.paymentId ||
          !order.exists || order.data().customerId !== uid ||
          order.data().status !== 'completed' ||
          await trustedPayableHalalas(tx, uid, order.data()) !== state.amount) {
        fail(409, 'ORDER_CHANGED_REVIEW_REQUIRED');
      }
      if (fresh.data().status === 'paid') return;
      const receipt = paymentsUsed.doc(state.paymentId);
      const receiptSnap = await tx.get(receipt);
      if (receiptSnap.exists && receiptSnap.data().orderId !== orderId) fail(409, 'PAYMENT_ALREADY_USED');
      if (!receiptSnap.exists) tx.create(receipt, {
        orderId, customerId: uid, amount: state.amount, currency: 'SAR',
        providerId: order.data().providerId || null,
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.update(stateRef(orderId), { status: 'paid', verifiedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp() });
      // Write only a verified flag to the order; no card or token details.
      tx.update(orderRef(orderId), { paymentStatus: 'paid',
        paymentVerifiedAt: FieldValue.serverTimestamp() });
    });
    return publicState({ ...state, status: 'paid' });
  }
  const nextStatus = verdict === 'failed' ? 'failed' : 'pending';
  await db.runTransaction(async tx => {
    const now = await tx.get(stateRef(orderId));
    if (now.exists && now.data().paymentId === state.paymentId && now.data().status !== 'paid') {
      tx.update(stateRef(orderId), { status: nextStatus, updatedAt: FieldValue.serverTimestamp() });
    }
  });
  return publicState({ ...state, status: nextStatus });
}

async function prepare(uid, body) {
  const id = requiredOrderId(body.orderId);
  const method = body.method;
  if (method !== 'new') fail(400, 'INVALID_METHOD');
  // Do not accept new saved-card or tokenization requests.
  if (body.saveCard === true || body.cardId !== undefined) fail(400, 'INVALID_REQUEST');
  await ownedOrder(uid, id);
  const old = await stateRef(id).get();
  if (old.exists && old.data().status !== 'paid') {
    // Always check the SAME previous payment first, before offering a new ID.
    await refresh(uid, id);
  }
  return db.runTransaction(async tx => {
    const [order, snap] = await Promise.all([tx.get(orderRef(id)), tx.get(stateRef(id))]);
    if (!order.exists || order.data().customerId !== uid) fail(404, 'ORDER_NOT_FOUND');
    if (order.data().status !== 'completed') fail(409, 'SERVICE_NOT_COMPLETED');
    const amount = await trustedPayableHalalas(tx, uid, order.data());
    const existing = snap.exists ? snap.data() : null;
    if (existing && existing.customerId !== uid) fail(403, 'NOT_ALLOWED');
    if (existing && existing.amount !== amount) fail(409, 'ORDER_CHANGED_REVIEW_REQUIRED');
    if (existing?.status === 'paid') return publicState(existing);
    if (existing && existing.status !== 'failed' && existing.status !== 'ready') {
      return publicState(existing); // pending/needs_review: never begin second charge
    }
    // A ready attempt uses the SAME UUID, even if the user switches payment method.
    // A new UUID is issued only after an authoritative 'failed' status.
    const paymentId = existing?.status === 'ready' ? existing.paymentId : crypto.randomUUID();
    const state = { orderId:id, customerId:uid, paymentId, amount, currency:'SAR',
      status:'ready', method,
      updatedAt:FieldValue.serverTimestamp(),
      ...(existing?.status === 'ready' ? {} : {createdAt:FieldValue.serverTimestamp()}) };
    tx.set(stateRef(id), state);
    return publicState({ ...state, updatedAt: undefined });
  });
}

module.exports = async function seerPaymentApi(req, res) {
  res.set('cache-control','no-store');
  try {
    if (req.method !== 'POST') fail(405, 'POST_REQUIRED');
    if (!req.is('application/json')) fail(415, 'JSON_REQUIRED');
    if (Number(req.get('content-length') || 0) > 4096) fail(413, 'REQUEST_TOO_LARGE');
    const uid = await authUser(req);
    const body = req.body || {};
    let data;
    switch (body.action) {
      case 'prepare': data = await prepare(uid, body); break;
      case 'status': data = await refresh(uid, requiredOrderId(body.orderId)); break;
      default: fail(400, 'INVALID_ACTION');
    }
    res.status(200).json(data);
  } catch (error) {
    // Never log upstream response bodies or authorization headers.
    if (!(error instanceof HttpError)) {
      // Emulator-only diagnostics: never log messages, bodies, tokens, keys or card details.
      if (process.env.GCLOUD_PROJECT === 'demo-seer' &&
          process.env.FIRESTORE_EMULATOR_HOST) {
        const safe = value => typeof value === 'string' &&
          /^[a-zA-Z0-9_-]{1,64}$/.test(value) ? value : 'unknown';
        const stack = typeof error?.stack === 'string' ? error.stack : '';
        const frame = stack.match(/(payment_(?:api|core)\.js):(\d+):(\d+)/);
        const source = frame ? `${frame[1]}:${frame[2]}` : 'unknown';
        console.error(`SEER_PAYMENT_SERVER_DIAGNOSTIC action=${safe(req.body?.action)} name=${safe(error?.name)} code=${safe(String(error?.code || 'none'))} source=${source}`);
      } else {
        console.error('Payment API internal error:', error?.name || 'Error');
      }
    }
    res.status(error instanceof HttpError ? error.status : 500).json({
      error:error instanceof HttpError ? error.code : 'PAYMENT_TEMPORARILY_UNAVAILABLE'
    });
  }
};
