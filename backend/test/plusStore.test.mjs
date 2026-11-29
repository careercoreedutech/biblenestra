// BIBLENESTRA PLUS ON THE STORES: Google Play and Apple In-App Purchase, end to end against the Worker (PGlite).
// Nothing here reaches Google or Apple. The Apple tests build a throwaway certificate chain (root → intermediate → leaf)
// with node:crypto, pin its root through env.__appleRootSha256, and sign StoreKit 2 style JWS with it, so the real
// verification code runs. The Google tests use an injected verifier, plus a fetch stub for the token exchange.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from '../dev/local-env.mjs';
import { q, one } from '../src/lib/db.js';
import { setConfig } from '../src/lib/wallet.js';
import { runPlusStoreCron, plusStoreProducts } from '../src/lib/plusStore.js';
import { verifyGoogleSubscription, googleSnapshot, playAccessToken } from '../src/lib/play.js';
import { verifyAppleJws, appleSnapshot } from '../src/lib/apple.js';

const app = createApp();
const PKG = 'com.biblenestra.app';
const RTDN = 'rtdn-test-token';
const DAY = 86400e3;
let env; // the test environment: Android via injected verifier, iPhone via a real pinned chain
let chainEnv; // the same database, with the Apple root pinned from the chain below
const ids = {};

// ─── a throwaway Apple-style certificate chain ───────────────────────────────────────────────────────────────────────
const lenBytes = (n) => {
  if (n < 128) return Buffer.from([n]);
  const b = []; let x = n;
  while (x > 0) { b.unshift(x & 255); x >>= 8; }
  return Buffer.from([0x80 | b.length, ...b]);
};
const der = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), lenBytes(body.length), body]); };
const seq = (...p) => der(0x30, ...p);
const set = (...p) => der(0x31, ...p);
const oid = (s) => {
  const n = s.split('.').map(Number);
  const bytes = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) {
    const enc = [v & 0x7f]; let x = v >> 7;
    while (x > 0) { enc.unshift((x & 0x7f) | 0x80); x >>= 7; }
    bytes.push(...enc);
  }
  return der(0x06, Buffer.from(bytes));
};
const int = (n) => der(0x02, Buffer.from([n]));
const name = (cn) => seq(set(seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))));
const SIG_OID = '1.2.840.10045.4.3.2'; // ecdsa-with-SHA256
function makeCert({ subject, issuer, subjectKey, issuerKey, serial }) {
  const algSig = seq(oid(SIG_OID));
  const tbs = seq(der(0xa0, int(2)), int(serial), algSig, name(issuer), seq(der(0x17, Buffer.from('250101000000Z')), der(0x17, Buffer.from('350101000000Z'))), name(subject), subjectKey.export({ type: 'spki', format: 'der' }));
  const sig = crypto.sign('sha256', tbs, { key: issuerKey, dsaEncoding: 'der' });
  return seq(tbs, algSig, der(0x03, Buffer.concat([Buffer.from([0]), sig])));
}
const gen = () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const rootK = gen(); const interK = gen(); const leafK = gen(); const evilK = gen();
const rootDer = makeCert({ subject: 'Test Root', issuer: 'Test Root', subjectKey: rootK.publicKey, issuerKey: rootK.privateKey, serial: 1 });
const interDer = makeCert({ subject: 'Test Intermediate', issuer: 'Test Root', subjectKey: interK.publicKey, issuerKey: rootK.privateKey, serial: 2 });
const leafDer = makeCert({ subject: 'Test Leaf', issuer: 'Test Intermediate', subjectKey: leafK.publicKey, issuerKey: interK.privateKey, serial: 3 });
const rootFp = crypto.createHash('sha256').update(rootDer).digest('hex');
const x5c = [leafDer, interDer, rootDer].map((d) => d.toString('base64'));
const b64u = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function signJws(payload, { key = leafK.privateKey, chain = x5c } = {}) {
  const h = b64u({ alg: 'ES256', x5c: chain, typ: 'JWT' });
  const p = b64u(payload);
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${sig.toString('base64url')}`;
}

// ─── Google: the injected checker answers from this map (a stand-in for subscriptionsv2) ───────────────────────────
const google = { map: {} };
const ms = (t) => new Date(t).toISOString();

async function call(e, user, method, path, body, headers = {}) {
  const h = { ...headers };
  if (user) h['X-Dev-User'] = user;
  let b;
  if (body !== undefined) { b = typeof body === 'string' ? body : JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await app.fetch(new Request(`http://api.test${path}`, { method, headers: h, body: b, redirect: 'manual' }), e || env);
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch (x) { json = text; }
  return { status: res.status, json };
}
const premiumOf = async (user) => (await call(null, user, 'GET', '/me')).json.premium;
const rtdn = (note, messageId) => call(null, null, 'POST', `/webhooks/plus/google?token=${RTDN}`, {
  message: { messageId, data: Buffer.from(JSON.stringify({ version: '1.0', packageName: PKG, eventTimeMillis: String(Date.now()), ...note })).toString('base64'), publishTime: new Date().toISOString() },
  subscription: 'projects/x/subscriptions/rtdn',
});

before(async () => {
  env = {
    __db: await makeDb(null), MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', GOOGLE_PLAY_PACKAGE_NAME: PKG, PLUS_RTDN_TOKEN: RTDN,
    __plusGoogleVerifier: async (e, { productId, purchaseToken }) => (google.map[purchaseToken] ? { ...google.map[purchaseToken], productId } : null),
  };
  chainEnv = { ...env, APPLE_BUNDLE_ID: PKG, __appleRootSha256: [rootFp] };
  for (const u of ['pa', 'pb', 'pc', 'pd', 'pe']) ids[u] = (await call(env, u, 'GET', '/me')).json.id;
});

// ─── tests ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Google service-account token: RS256 JWT is signed with the key and exchanged for an access token (fetch stubbed)', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { client_email: 'plus-verifier@example.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const seen = [];
  const fetchFn = async (url, opts = {}) => {
    seen.push({ url, body: String(opts.body || '') });
    return new Response(JSON.stringify({ access_token: 'stub-token', expires_in: 3600 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const e = { GOOGLE_PLAY_PACKAGE_NAME: PKG, GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) };
  const token = await playAccessToken(e, { fetchFn, now: Date.now() });
  assert.equal(token, 'stub-token');
  assert.equal(seen[0].url, 'https://oauth2.googleapis.com/token');
  const assertion = new URLSearchParams(seen[0].body).get('assertion');
  const [h, p, s] = assertion.split('.');
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'RS256');
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).scope, 'https://www.googleapis.com/auth/androidpublisher');
  assert.equal(crypto.verify('sha256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')), true, 'the JWT must verify with the service account key');
});

test('Google subscription check: fetches subscriptionsv2, maps the state, and acknowledges a new purchase', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { client_email: 'ack@example.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const e = { GOOGLE_PLAY_PACKAGE_NAME: PKG, GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) };
  const calls = [];
  const expiry = new Date(Date.now() + 7 * DAY).toISOString();
  const fetchFn = async (url, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${url}`);
    if (url.startsWith('https://oauth2')) return new Response(JSON.stringify({ access_token: 'ack-token', expires_in: 3600 }));
    if (url.includes('/purchases/subscriptionsv2/tokens/')) {
      return new Response(JSON.stringify({ subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING', latestOrderId: 'GPA.9',
        lineItems: [{ productId: 'bn_plus_weekly', expiryTime: expiry, autoRenewingPlan: { autoRenewEnabled: true }, offerDetails: { basePlanId: 'weekly' } }] }));
    }
    if (url.endsWith(':acknowledge')) return new Response('{}', { status: 200 });
    return new Response('unexpected', { status: 500 });
  };
  const snap = await verifyGoogleSubscription(e, { productId: 'bn_plus_weekly', purchaseToken: 'tok-ack' }, { fetchFn });
  assert.equal(snap.status, 'active'); assert.equal(snap.autoRenew, true); assert.equal(snap.acknowledged, true);
  assert.equal(snap.expiresAt, expiry); assert.equal(snap.latestRef, 'GPA.9');
  assert.ok(calls.some((c) => c.startsWith('POST https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.biblenestra.app/purchases/subscriptions/bn_plus_weekly/tokens/tok-ack:acknowledge')));
  // the state table: every Google state maps to what the app is allowed to show
  const st = (s, exp = Date.now() + DAY) => googleSnapshot({ subscriptionState: s, lineItems: [{ productId: 'x', expiryTime: new Date(exp).toISOString() }] }, 'x').status;
  assert.equal(st('SUBSCRIPTION_STATE_IN_GRACE_PERIOD'), 'active');
  assert.equal(st('SUBSCRIPTION_STATE_CANCELED'), 'cancelled');
  assert.equal(st('SUBSCRIPTION_STATE_ON_HOLD'), 'on_hold');
  assert.equal(st('SUBSCRIPTION_STATE_PENDING'), 'pending');
  assert.equal(st('SUBSCRIPTION_STATE_REVOKED'), 'refunded');
  assert.equal(st('SUBSCRIPTION_STATE_ACTIVE', Date.now() - DAY), 'expired', 'an active state past its expiry is expired');
  assert.equal(st('SOMETHING_NEW'), 'expired', 'an unknown state fails closed');
  // a purchase for another product is refused
  await assert.rejects(verifyGoogleSubscription(e, { productId: 'bn_other', purchaseToken: 'tok-ack' }, { fetchFn: async (url) => (url.startsWith('https://oauth2') ? new Response(JSON.stringify({ access_token: 'x', expires_in: 3600 })) : new Response(JSON.stringify({ subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', lineItems: [{ productId: 'bn_plus_weekly', expiryTime: expiry }] }))) }), (err) => err.code === 'PURCHASE_NOT_VERIFIED');
});

test('Android: a verified purchase grants Plus once; the same token is idempotent and belongs to one account', async () => {
  google.map['tok-1'] = { status: 'active', expiresAt: ms(Date.now() + 30 * DAY), autoRenew: true, acknowledged: true, latestRef: 'GPA.1', test: false };
  const r = await call(env, 'pa', 'POST', '/plus/store/verify', { platform: 'android', productId: 'bn_plus_monthly', purchaseToken: 'tok-1' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.subscription.planId, 'monthly'); assert.equal(r.json.subscription.hasAccess, true); assert.equal(r.json.subscription.provider, 'play');
  assert.equal(r.json.premium, true);
  assert.equal(await premiumOf('pa'), true);
  const again = await call(env, 'pa', 'POST', '/plus/store/verify', { platform: 'android', productId: 'bn_plus_monthly', purchaseToken: 'tok-1' });
  assert.equal(again.json.subscription.id, r.json.subscription.id, 'one row per purchase token');
  assert.equal((await q(env, `SELECT count(*)::int AS n FROM plus_store_subscriptions WHERE store_ref = 'tok-1'`))[0].n, 1);
  // another BibleNestra account cannot claim the same Google purchase
  const other = await call(env, 'pb', 'POST', '/plus/store/verify', { platform: 'android', productId: 'bn_plus_monthly', purchaseToken: 'tok-1' });
  assert.equal(other.status, 409); assert.equal(other.json.code, 'PURCHASE_LINKED_ELSEWHERE');
  assert.equal(await premiumOf('pb'), false);
  // refusals
  assert.equal((await call(env, 'pa', 'POST', '/plus/store/verify', { platform: 'android', productId: 'bn_other', purchaseToken: 'tok-1' })).json.code, 'BAD_PRODUCT');
  assert.equal((await call(env, 'pa', 'POST', '/plus/store/verify', { platform: 'web', productId: 'bn_plus_monthly', purchaseToken: 'tok-1' })).json.code, 'BAD_PLATFORM');
  google.map['tok-unknown'] = null;
  assert.equal((await call(env, 'pa', 'POST', '/plus/store/verify', { platform: 'android', productId: 'bn_plus_monthly', purchaseToken: 'tok-unknown' })).json.code, 'PURCHASE_NOT_VERIFIED');
});

test('Android: Google renewal and cancellation arrive by RTDN; the state is re-read from Google, duplicates and wrong tokens are refused', async () => {
  const before = await q(env, 'SELECT premium_until FROM users WHERE id = $1', [ids.pa]);
  google.map['tok-1'] = { status: 'active', expiresAt: ms(Date.now() + 60 * DAY), autoRenew: true, acknowledged: true, latestRef: 'GPA.2' };
  assert.equal((await rtdn({ subscriptionNotification: { version: '1.0', notificationType: 2, purchaseToken: 'tok-1', subscriptionId: 'bn_plus_monthly' } }, 'm-renew')).status, 200);
  const after = await q(env, 'SELECT premium_until FROM users WHERE id = $1', [ids.pa]);
  assert.ok(new Date(after[0].premium_until) > new Date(before[0].premium_until), 'renewal extends access');
  assert.equal((await rtdn({ subscriptionNotification: { notificationType: 2, purchaseToken: 'tok-1', subscriptionId: 'bn_plus_monthly' } }, 'm-renew')).json.duplicate, true, 'the same message twice changes nothing');
  assert.equal((await call(null, null, 'POST', '/webhooks/plus/google?token=wrong', { message: { messageId: 'm-x', data: '' } })).status, 403);
  assert.equal((await rtdn({ subscriptionNotification: { notificationType: 4, purchaseToken: 'tok-nobody', subscriptionId: 'bn_plus_monthly' } }, 'm-nobody')).json.ignored, 'unknown purchase');
  // cancelled: still Plus until the period ends, no renewal
  google.map['tok-1'] = { status: 'cancelled', expiresAt: ms(Date.now() + 20 * DAY), autoRenew: false, acknowledged: true, latestRef: 'GPA.3' };
  assert.equal((await rtdn({ subscriptionNotification: { notificationType: 3, purchaseToken: 'tok-1', subscriptionId: 'bn_plus_monthly' } }, 'm-cancel')).status, 200);
  const row = await one(env, `SELECT * FROM plus_store_subscriptions WHERE store_ref = 'tok-1'`);
  assert.equal(row.status, 'cancelled'); assert.equal(row.auto_renew, false);
  assert.equal(await premiumOf('pa'), true);
  const plus = (await call(env, 'pa', 'GET', '/plus?platform=android')).json;
  assert.equal(plus.subscription.hasAccess, true); assert.equal(plus.subscription.renewsOn, null); assert.equal(plus.store.subscription.provider, 'play');
  // the app cannot cancel a store subscription: the store does it
  const c = await call(env, 'pa', 'POST', '/plus/cancel');
  assert.equal(c.status, 409); assert.equal(c.json.code, 'STORE_MANAGED');
  assert.match(c.json.manageUrl, /^https:\/\/play\.google\.com\/store\/account\/subscriptions\?sku=bn_plus_monthly/);
});

test('Android: a refund (REVOKED) ends access at once', async () => {
  google.map['tok-1'] = { status: 'refunded', expiresAt: ms(Date.now() + 20 * DAY), autoRenew: false, acknowledged: true, latestRef: 'GPA.4' };
  assert.equal((await rtdn({ subscriptionNotification: { notificationType: 12, purchaseToken: 'tok-1', subscriptionId: 'bn_plus_monthly' } }, 'm-revoke')).status, 200);
  assert.equal(await premiumOf('pa'), false);
});

test('iPhone: a StoreKit 2 transaction is verified against the pinned chain and grants Plus (trial shown)', async () => {
  const now = Date.now();
  const tx = { transactionId: '2000', originalTransactionId: '1000', productId: 'bn_plus_weekly', bundleId: PKG, environment: 'Sandbox', type: 'Auto-Renewable Subscription',
    purchaseDate: now, expiresDate: now + 3 * DAY, signedDate: now, offerType: 1 };
  const jws = signJws(tx);
  const r = await call(chainEnv, 'pc', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_weekly', signedTransaction: jws });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.subscription.planId, 'weekly'); assert.equal(r.json.subscription.provider, 'apple'); assert.equal(r.json.subscription.inTrial, true);
  assert.equal(r.json.subscription.hasAccess, true); assert.equal(r.json.premium, true);
  // the same subscription again is one row
  await call(chainEnv, 'pc', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_weekly', signedTransaction: jws });
  assert.equal((await q(env, `SELECT count(*)::int AS n FROM plus_store_subscriptions WHERE store_ref = '1000'`))[0].n, 1);
});

test('iPhone: forged, mis-signed, other-app and unpinned transactions are refused', async () => {
  const now = Date.now();
  const base = { transactionId: '3000', originalTransactionId: '3000', productId: 'bn_plus_monthly', bundleId: PKG, environment: 'Sandbox', expiresDate: now + 30 * DAY, signedDate: now };
  const forged = signJws(base, { key: evilK.privateKey }); // leaf certificate says one key, another key signed it
  assert.equal((await call(chainEnv, 'pd', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_monthly', signedTransaction: forged })).json.code, 'PURCHASE_NOT_VERIFIED');
  assert.equal((await call(chainEnv, 'pd', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_monthly', signedTransaction: signJws({ ...base, bundleId: 'com.other.app' }) })).json.code, 'PURCHASE_NOT_VERIFIED');
  const unpinned = { ...chainEnv, __appleRootSha256: ['00'.repeat(32)] };
  assert.equal((await call(unpinned, 'pd', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_monthly', signedTransaction: signJws(base) })).json.code, 'PURCHASE_NOT_VERIFIED');
  const tampered = signJws(base).replace(/\.[^.]+\./, `.${Buffer.from(JSON.stringify({ ...base, expiresDate: now + 900 * DAY })).toString('base64url')}.`);
  assert.equal((await call(chainEnv, 'pd', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_monthly', signedTransaction: tampered })).json.code, 'PURCHASE_NOT_VERIFIED');
  // a store that is not set up here says so, and nothing is granted
  assert.equal((await call(env, 'pd', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_monthly', signedTransaction: signJws(base) })).json.code, 'STORE_NOT_CONFIGURED');
  assert.equal(await premiumOf('pd'), false);
  // the library itself: the payload comes back only when every check holds
  assert.equal((await verifyAppleJws(signJws(base), { roots: [rootFp] })).originalTransactionId, '3000');
  await assert.rejects(verifyAppleJws(signJws(base), { roots: ['11'.repeat(32)] }), /pinned Apple root/);
  const snapActive = appleSnapshot({ ...base, originalTransactionId: '3000' }, { autoRenewStatus: 1 }, now);
  assert.equal(snapActive.status, 'active'); assert.equal(snapActive.autoRenew, true);
  assert.equal(appleSnapshot({ ...base, revocationDate: now - 1000 }, {}, now).status, 'refunded');
  assert.equal(appleSnapshot({ ...base, expiresDate: now - 1000 }, {}, now).status, 'expired');
});

test('iPhone: renewal, cancellation and refund notifications (App Store Server Notifications V2) are verified, ordered and deduplicated', async () => {
  const now = Date.now();
  const tx = (over) => ({ transactionId: '4000', originalTransactionId: '4000', productId: 'bn_plus_yearly', bundleId: PKG, environment: 'Sandbox', expiresDate: now + 365 * DAY, signedDate: now, ...over });
  const jwsSigned = await call(chainEnv, 'pe', 'POST', '/plus/store/verify', { platform: 'ios', productId: 'bn_plus_yearly', signedTransaction: signJws(tx({})) });
  assert.equal(jwsSigned.status, 200, JSON.stringify(jwsSigned.json));
  const notify = (type, uuid, data) => call(chainEnv, null, 'POST', '/webhooks/plus/apple', { signedPayload: signJws({ notificationType: type, notificationUUID: uuid, data: { bundleId: PKG, environment: 'Sandbox', ...data }, version: '2.0', signedDate: Date.now() }) });
  const renewal = signJws({ autoRenewStatus: 1, productId: 'bn_plus_yearly' });
  // a newer renewal extends access
  const r1 = await notify('DID_RENEW', 'uuid-renew', { signedTransactionInfo: signJws(tx({ transactionId: '4001', expiresDate: now + 730 * DAY, signedDate: now + 5000 })), signedRenewalInfo: renewal });
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  const row = await one(env, `SELECT * FROM plus_store_subscriptions WHERE store_ref = '4000'`);
  assert.ok(new Date(row.expires_at).getTime() > now + 700 * DAY, 'renewal moves the expiry');
  assert.equal((await notify('DID_RENEW', 'uuid-renew', { signedTransactionInfo: signJws(tx({})) })).json.duplicate, true);
  // an older transaction arriving late does not roll access back
  await notify('DID_RENEW', 'uuid-late', { signedTransactionInfo: signJws(tx({ transactionId: '3999', expiresDate: now + 2 * DAY, signedDate: now - 3600e3 })) });
  assert.ok(new Date((await one(env, `SELECT expires_at FROM plus_store_subscriptions WHERE store_ref = '4000'`)).expires_at).getTime() > now + 700 * DAY);
  // a forged notification is refused with 400
  const forged = await call(chainEnv, null, 'POST', '/webhooks/plus/apple', { signedPayload: signJws({ notificationType: 'DID_RENEW', notificationUUID: 'uuid-forged', data: {} }, { key: evilK.privateKey }) });
  assert.equal(forged.status, 400); assert.equal(forged.json.code, 'BAD_SIGNATURE');
  // cancelled at Apple: access stays until the end of the period
  const cancelled = await notify('DID_CHANGE_RENEWAL_STATUS', 'uuid-cancel', { signedTransactionInfo: signJws(tx({ transactionId: '4002', signedDate: Date.now() + 9000 })), signedRenewalInfo: signJws({ autoRenewStatus: 0 }) });
  assert.equal(cancelled.json.status, 'cancelled');
  assert.equal(await premiumOf('pe'), true);
  // refund: access ends now
  const refund = await notify('REFUND', 'uuid-refund', { signedTransactionInfo: signJws(tx({ transactionId: '4003', revocationDate: Date.now(), signedDate: Date.now() + 20000 })) });
  assert.equal(refund.json.status, 'refunded');
  assert.equal(await premiumOf('pe'), false);
});

test('a refund ends this purchase, but keeps the end of another running purchase', async () => {
  // pc has an Apple weekly (3 days) from earlier; give it a longer Google purchase too, then refund the Google one
  google.map['tok-long'] = { status: 'active', expiresAt: ms(Date.now() + 90 * DAY), autoRenew: true, acknowledged: true, latestRef: 'GPA.L' };
  await call(env, 'pc', 'POST', '/plus/store/verify', { platform: 'android', productId: 'bn_plus_yearly', purchaseToken: 'tok-long' });
  assert.equal(await premiumOf('pc'), true);
  google.map['tok-long'] = { status: 'refunded', expiresAt: ms(Date.now() + 90 * DAY), autoRenew: false, acknowledged: true, latestRef: 'GPA.LR' };
  await rtdn({ subscriptionNotification: { notificationType: 12, purchaseToken: 'tok-long', subscriptionId: 'bn_plus_yearly' } }, 'm-long-revoke');
  // the Apple weekly (3 days from the earlier verify) is still running, so access is what it grants
  const until = (await one(env, `SELECT premium_until FROM users WHERE id = $1`, [ids.pc])).premium_until;
  assert.ok(until && new Date(until) > new Date(), 'the other running purchase still grants access');
});

test('cron re-checks live store subscriptions and records what changed', async () => {
  google.map['tok-cron'] = { status: 'active', expiresAt: ms(Date.now() + 25 * DAY), autoRenew: true, acknowledged: true, latestRef: 'GPA.C' };
  await call(env, 'pd', 'POST', '/plus/store/verify', { platform: 'android', productId: 'bn_plus_weekly', purchaseToken: 'tok-cron' });
  await q(env, `UPDATE plus_store_subscriptions SET last_checked_at = NULL WHERE store_ref = 'tok-cron'`);
  google.map['tok-cron'] = { status: 'expired', expiresAt: ms(Date.now() - DAY), autoRenew: false, acknowledged: true, latestRef: 'GPA.C2' };
  const first = await runPlusStoreCron(env, { now: new Date() });
  assert.ok(first.refreshed >= 1, JSON.stringify(first));
  const row = await one(env, `SELECT status FROM plus_store_subscriptions WHERE store_ref = 'tok-cron'`);
  assert.equal(row.status, 'expired');
  // checked just now: not checked again, and expired rows are not in the live set
  const second = await runPlusStoreCron(env, { now: new Date() });
  assert.equal(second.checked, 0);
});

test('product ids come from admin settings (not a release); bad values are refused', async () => {
  assert.equal((await plusStoreProducts(env)).weekly, 'bn_plus_weekly');
  await setConfig(env, 'plus_store_products', { weekly: 'bn_plus_weekly_v2', monthly: 'bn_plus_monthly', yearly: 'bn_plus_yearly' }, null);
  const p = (await call(env, 'pa', 'GET', '/plus?platform=ios')).json;
  assert.equal(p.plans.find((x) => x.id === 'weekly').productId, 'bn_plus_weekly_v2');
  assert.equal(p.plans.find((x) => x.id === 'weekly').trialDays, 3);
  assert.equal(p.store.platform, 'ios'); assert.equal(p.store.available, false);
  await assert.rejects(setConfig(env, 'plus_store_products', { weekly: 'x' }, null));
  await setConfig(env, 'plus_store_products', { weekly: 'bn_plus_weekly', monthly: 'bn_plus_monthly', yearly: 'bn_plus_yearly' }, null);
});

test('the Plus store keeps the audit trail: verifications, notifications and cron changes are recorded once', async () => {
  const events = await q(env, `SELECT provider, kind, status FROM plus_store_events WHERE provider = 'play' AND store_ref = 'tok-1' ORDER BY id`);
  assert.ok(events.length >= 3, JSON.stringify(events));
  const dupes = await q(env, `SELECT event_id, count(*)::int AS n FROM plus_store_events WHERE event_id IS NOT NULL GROUP BY event_id HAVING count(*) > 1`);
  assert.deepEqual(dupes, []);
});
