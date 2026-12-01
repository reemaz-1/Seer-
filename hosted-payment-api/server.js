"use strict";

// Standalone HTTPS-proxy-compatible Node service for a restricted Moyasar
// Sandbox demonstration. Render terminates TLS; this process never handles PAN/CVC.
const http = require('node:http');
const fs = require('node:fs');
const admin = require('firebase-admin');

const PROJECT_ID = 'seer-8fd7c'; // Explicit safeguard for this team's project.
function configured() {
  if (process.env.FIREBASE_PROJECT_ID !== PROJECT_ID ||
      process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST ||
      process.env.GCLOUD_PROJECT === 'demo-seer') {
    throw new Error('HOSTED_PROJECT_CONFIGURATION_REJECTED');
  }
  if (typeof process.env.MOYASAR_SECRET_KEY !== 'string' ||
      !process.env.MOYASAR_SECRET_KEY.startsWith('sk_test_') ||
      process.env.MOYASAR_SECRET_KEY.length < 18) {
    throw new Error('SANDBOX_KEY_REQUIRED');
  }
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!file || !fs.existsSync(file)) throw new Error('SERVICE_CREDENTIALS_REQUIRED');
  // Only assert the project ID: never print service account or private key content.
  let credentials;
  try { credentials = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (_) { throw new Error('SERVICE_CREDENTIALS_INVALID'); }
  if (credentials.project_id !== PROJECT_ID ||
      typeof credentials.private_key !== 'string' ||
      typeof credentials.client_email !== 'string') {
    throw new Error('SERVICE_CREDENTIALS_PROJECT_MISMATCH');
  }
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.applicationDefault(),
      projectId: PROJECT_ID,
    });
  }
}
configured();
const paymentApi = require('./payment_api');
const MAX_BYTES = 4096;

function respond(res, code, payload) {
  res.writeHead(code, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const pathname = req.url?.split('?')[0];
  if (req.method === 'GET' && pathname === '/health') {
    respond(res, 200, { status: 'ok', mode: 'sandbox' });
    return;
  }
  if (pathname !== '/payments') { respond(res, 404, {error:'NOT_FOUND'}); return; }
  if (req.method !== 'POST') { respond(res, 405, {error:'POST_REQUIRED'}); return; }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    respond(res, 415, {error:'JSON_REQUIRED'}); return;
  }
  const parts = [];
  let length = 0;
  try {
    for await (const chunk of req) {
      length += chunk.length;
      if (length > MAX_BYTES) { respond(res, 413, {error:'REQUEST_TOO_LARGE'}); return; }
      parts.push(chunk);
    }
  } catch (_) {
    if (!res.writableEnded) respond(res, 400, {error:'INVALID_REQUEST'});
    return;
  }
  let body;
  try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch (_) { respond(res, 400, {error:'INVALID_JSON'}); return; }
  if (body === null || Array.isArray(body) || typeof body !== 'object') {
    respond(res, 400, {error:'INVALID_JSON'}); return;
  }
  const adapterReq = {
    method: req.method,
    body,
    get(name) { return req.headers[String(name).toLowerCase()] || ''; },
    is(type) { return type === 'application/json'; },
  };
  const adapterRes = {
    statusCode: 200,
    set(name, value) { res.setHeader(name, value); return adapterRes; },
    status(value) { adapterRes.statusCode = value; return adapterRes; },
    json(data) {
      if (!res.writableEnded) respond(res, adapterRes.statusCode, data);
      return adapterRes;
    },
  };
  try { await paymentApi(adapterReq, adapterRes); }
  catch (_) { if (!res.writableEnded) respond(res, 500, {error:'PAYMENT_TEMPORARILY_UNAVAILABLE'}); }
});

const port = Number(process.env.PORT || 10000);
server.listen(port, '0.0.0.0', () => {
  console.log('SEER Moyasar Sandbox service ready');
});
