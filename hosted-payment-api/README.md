# SEER — Hosted Moyasar Sandbox (Render)

**Evaluation-only backend** for `seer-8fd7c`; **never** use a `sk_live_` key or real card. The API does NOT handle or log card numbers/CVC. Do not deploy without checking your team has authority to access Firebase and the test merchant.

## What was changed

- New standalone Node 22 service; no Firebase Cloud Functions or Blaze required.
- Preserves SEER's original `prepare` / `status`, Firebase ID token check, Moyasar verification, idempotency and Firestore transactions.
- **ADDED** preflight: recompute fee from Firestore `lookup_data/service_prices`, the authenticated customer's vehicle and canonical `orders.price`. If mismatched/missing, fail closed with `ORDER_CHANGED_REVIEW_REQUIRED`.
- Refuses `demo-seer`, Firebase emulators, and any project except `seer-8fd7c`. Refuses non-`sk_test_` secrets.
- Does not expose receipts or card data in Firestore.

## Prerequisites — check before deploying

1. You or a team member authorized to manage Firebase/Render must configure credentials. Never upload a JSON credential file or private key to GitHub, ChatGPT, Flutter, or an issue/PR.
2. `seer-8fd7c` must already contain `lookup_data/service_prices` with a **complete** admin-controlled tariff (`byOption`, `towingPerKm`). Security rules in the reviewed zip deny client writes to this collection, but ensure deployed rules really match.
3. Only **canonical** completed orders with a positive numeric `price` can be paid; old `estimatedPrice/finalPrice` orders and free washes **fail closed** pending a proper backend migration/loyalty ledger. This is intentional: client-writable legacy prices must not become payment authority.
4. Keep test merchant keys from the same Moyasar merchant account on Flutter (`pk_test_`) and on Render (`sk_test_`).
5. This is a sandbox demonstration, not payment production approval; App Check, rate limiting, integration tests against live Firebase, monitoring and a formal security review are necessary for a real-money launch.

## Configure Render Web Service

- Link the team's GitHub repo. The new folder **must be committed and pushed** first; do not add unrelated files/backups.
- Runtime: **Node**. **Root Directory:** `hosted-payment-api`.
- **Build Command:** `npm install --omit=dev`.
- **Start Command:** `npm start`.
- Plan: as allowed by Render. Free service may spin down after 15 min and wake slowly.
- Environment variables:
  - `FIREBASE_PROJECT_ID` = `seer-8fd7c`
  - `MOYASAR_SECRET_KEY` = your Moyasar **secret** `sk_test_...` (set in Render dashboard only)
  - `GOOGLE_APPLICATION_CREDENTIALS` = `/etc/secrets/seer-payment-service-account.json`
  - `NODE_ENV` = `production`
- Under **Secret Files**, add `seer-payment-service-account.json` from an authorized, securely issued **least-privilege** Firebase service account for `seer-8fd7c`. Never put it in Git or share it by chat. Consider workload identity instead of a long-lived key for lasting deployments. Restrict access, remove/rotate the key after the evaluation if no longer needed.
- Do not set `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST` or `GCLOUD_PROJECT=demo-seer`.

The service should expose:
- `GET https://YOUR-SERVICE.onrender.com/health` => `{"status":"ok","mode":"sandbox"}`
- `POST https://YOUR-SERVICE.onrender.com/payments` => requires Firebase `Authorization: Bearer <id-token>`; no public unauthenticated charge endpoint.

If no service credentials are configured, the service intentionally **will not start**.

## Flutter: enable API on each phone

In the team's `customer` folder, run an authenticated **test** build:

```sh
flutter run --debug -t lib/main.dart \
  --dart-define=SEER_DEMO_EMULATORS=false \
  --dart-define=SEER_PAYMENTS_API_BASE=https://YOUR-SERVICE.onrender.com/payments \
  --dart-define=MOYASAR_PK_TEST=pk_test_YOUR_PUBLISHABLE_KEY
```

There is NO `--dart-define` for the Moyasar secret. Never put the secret in Flutter. All teammates use the same URL but their own signed-in Firebase customer accounts. For a release-mode build the URL must be HTTPS.

Test only a new **completed, unpaid** order with a valid catalog price. Verify Moyasar Sandbox shows a successful test transaction and Firestore `orders/<orderId>.paymentStatus` becomes `paid`; the `orderPaymentStates` and `verifiedPayments` records are private to server. If any state is pending, check status rather than pressing Pay repeatedly.

## Check before committing

```sh
cd hosted-payment-api
node --check server.js
node --check payment_api.js
npm test
```

**Do not use `git add .` in the existing worktree:** there are backups/experiments and many mixed staged/unstaged files. Stage only reviewed files.

## Caveats

- We performed static checks and pure tests, **not** a real Firebase/Render deployment or end-to-end success on `seer-8fd7c`.
- Client creates orders directly. Rechecking a trusted tariff at checkout mitigates price tampering but is **not** a full server-owned order creation flow or an independent proof of geographic/service fulfilment.
- Payment-only hosting does not enable `seerCreateOrderApi`: that route is still local emulator-only.
- The Flutter app's timeout is 18 seconds in the supplied source. Free hosting cold start may exceed this; keep it warm before the demo or independently adjust the request timeout and test behavior.
