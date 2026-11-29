// GOOGLE PLAY BILLING — the ONE shared Play module (brief 3.4). Used by the wallet store (coin / credit packs, Dating
// Plus / VIP: lib/walletStore.js) and by Memberships (lib/memberships.js re-exports these names unchanged).
//
//   playConfigured(env)            true once GOOGLE_PLAY_PACKAGE_NAME + GOOGLE_PLAY_SERVICE_ACCOUNT_JSON exist
//   verifyPlayPurchase(env, { productId, purchaseToken, type })
//                                  server-side verification → { productId, purchaseToken, orderId, expiresAt, priceMinor,
//                                  currency, raw }. Fails CLOSED: PAYMENTS_NOT_CONFIGURED until the real Google API call
//                                  below is written. Never grant anything without it.
//   testerAllowed(env, user, { flag, list })   test checkout / test purchase gate (flag env = true AND admin or listed)
//   storeMethod(env, platform)     the store row for a checkout sheet (Google Play / Apple IAP, "Coming soon" when off)
//
// Tests (and only tests) may inject env.__playVerifier(env, { productId, purchaseToken, type }) to simulate Google's
// answer. The returned productId / purchaseToken are still checked against what was asked for.
//
// Each feature keeps its own ONE activation function, called only after verifyPlayPurchase() succeeded:
//   wallet packs / Dating subscriptions → walletStore.activatePurchase()   (idempotent: ledger ref purchase:<id>)
//   memberships                          → memberships.activateVerifiedPlayPurchase()
// A purchase token may only ever be used once (unique indexes: wallet_purchases (provider, provider_ref),
// membership_subscriptions purchase_token, coin_ledger_purchase_ref for legacy Kingdom Coins).
import { ApiError, bad } from './http.js';

export const isOn = (v) => ['1', 'true', 'yes', 'on'].includes(String(v || '').trim().toLowerCase());
export const isPlatformAdmin = (u) => !!u && u.role === 'admin';
const listEnv = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

export const playConfigured = (env) => !!(env && env.GOOGLE_PLAY_PACKAGE_NAME && env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON);

export const PAYMENTS_SOON = 'Payments are coming soon — ask an admin for access.';
export function paymentsNotConfigured() {
  return new ApiError(503, 'PAYMENTS_NOT_CONFIGURED', PAYMENTS_SOON);
}

/** flag env is on AND (platform admin OR user listed in the list env by id / handle / dev name). */
export function testerAllowed(env, user, { flag, list }) {
  if (!user || !isOn(env[flag])) return false;
  if (isPlatformAdmin(user)) return true;
  const allowed = listEnv(env[list]).map((s) => s.toLowerCase());
  const keys = [user.id, user.handle, user.clerk_id, String(user.clerk_id || '').replace(/^dev_/, '')].filter(Boolean).map((s) => String(s).toLowerCase());
  return keys.some((k) => allowed.includes(k));
}

/** Store payment row for a checkout sheet. android / web → Google Play, ios → Apple IAP (slot only). */
export function storeMethod(env, platform = 'android', id = 'play') {
  if (platform === 'ios') return { id: 'apple', label: 'Apple In-App Purchase', provider: 'apple', available: false, note: 'Coming soon' };
  const on = playConfigured(env);
  return { id, label: 'Google Play', provider: 'play', available: on, note: on ? 'Billed by Google Play' : 'Coming soon' };
}

/**
 * PLAY BILLING HOOK (Phase 3). Verifies a purchase token server-side.
 * To switch on: set GOOGLE_PLAY_PACKAGE_NAME and GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (wrangler secret), then implement
 * the call below with a service-account OAuth token (scope androidpublisher):
 *   type 'subscription': GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{package}/purchases/subscriptionsv2/tokens/{token}
 *   type 'pack' (one-time, consumable): GET .../applications/{package}/purchases/products/{productId}/tokens/{token}
 * Check productId, purchaseState = PURCHASED / subscriptionState = ACTIVE, read orderId / expiryTime / price, then
 * acknowledge (subscriptions, memberships) or consume (coin packs) the purchase. Until then: PAYMENTS_NOT_CONFIGURED.
 */
export async function verifyPlayPurchase(env, { productId, purchaseToken, type = 'pack' } = {}) {
  const injected = typeof env.__playVerifier === 'function';
  if (!injected && !playConfigured(env)) throw paymentsNotConfigured();
  if (!productId || !purchaseToken) throw bad('productId and purchaseToken are required', 'BAD_PURCHASE');
  let v;
  if (injected) v = await env.__playVerifier(env, { productId, purchaseToken, type });
  else throw paymentsNotConfigured(); // Not implemented until the Play developer account exists — fail closed.
  if (!v || v.productId !== productId || v.purchaseToken !== purchaseToken) throw new ApiError(402, 'PURCHASE_NOT_VERIFIED', 'The store could not confirm this purchase');
  return { orderId: null, expiresAt: null, priceMinor: null, currency: null, raw: {}, ...v };
}

// ─── GOOGLE PLAY SUBSCRIPTIONS (BibleNestra Plus: lib/plusStore.js) ─────────────────────────────────────────────────
// verifyPlayPurchase() above stays fail-closed for the wallet / membership flows. Plus uses the functions below:
// androidpublisher v3 purchases.subscriptionsv2.get (+ purchases.subscriptions.acknowledge), authenticated with a JWT
// that the service account signs (RS256, WebCrypto) and exchanges for an access token (scope androidpublisher).
const PLAY_API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
let tokenCache = { key: '', token: null, exp: 0 };

const b64url = (input) => {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const pkcs8FromPem = (pem) => Uint8Array.from(atob(String(pem).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));

function serviceAccount(env) {
  const raw = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  const sa = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!sa || !sa.client_email || !sa.private_key) throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON needs client_email and private_key');
  return sa;
}

/** Access token for the Play Developer API (cached until a few minutes before it expires). */
export async function playAccessToken(env, { fetchFn = fetch, now = Date.now() } = {}) {
  const sa = serviceAccount(env);
  if (tokenCache.token && tokenCache.key === sa.client_email && tokenCache.exp - 120e3 > now) return tokenCache.token;
  const iat = Math.floor(now / 1000);
  const claims = { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: sa.token_uri || GOOGLE_TOKEN_URL, iat, exp: iat + 3600 };
  const input = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey('pkcs8', pkcs8FromPem(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input));
  const res = await fetchFn(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${input}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  const data = await res.json();
  tokenCache = { key: sa.client_email, token: data.access_token, exp: now + Number(data.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

const playBase = (env) => `${PLAY_API}/${encodeURIComponent(env.GOOGLE_PLAY_PACKAGE_NAME)}`;

/** GET purchases.subscriptionsv2 → the raw Google answer. */
export async function getPlaySubscription(env, { purchaseToken }, { fetchFn = fetch, now } = {}) {
  const token = await playAccessToken(env, { fetchFn, now });
  const res = await fetchFn(`${playBase(env)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw new Error(`Google Play subscriptionsv2 ${res.status}`);
  return res.json();
}

/** POST purchases.subscriptions.acknowledge (required within 3 days, or Google refunds the purchase). */
export async function acknowledgePlaySubscription(env, { productId, purchaseToken }, { fetchFn = fetch, now } = {}) {
  const token = await playAccessToken(env, { fetchFn, now });
  const res = await fetchFn(`${playBase(env)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}',
  });
  if (!res.ok) throw new Error(`Google Play acknowledge ${res.status}`);
  return true;
}

const GOOGLE_STATE = {
  SUBSCRIPTION_STATE_ACTIVE: 'active',
  SUBSCRIPTION_STATE_IN_GRACE_PERIOD: 'active', // Google keeps access during the grace period
  SUBSCRIPTION_STATE_CANCELED: 'cancelled', // still valid until the expiry time
  SUBSCRIPTION_STATE_ON_HOLD: 'on_hold',
  SUBSCRIPTION_STATE_PAUSED: 'on_hold',
  SUBSCRIPTION_STATE_EXPIRED: 'expired',
  SUBSCRIPTION_STATE_PENDING: 'pending', // purchase not confirmed yet: no access
  SUBSCRIPTION_STATE_REVOKED: 'refunded',
};

/** Google answer → the state plusStore.js stores. null when the purchase is not for `productId`. */
export function googleSnapshot(data, productId, now = Date.now()) {
  const items = (data && data.lineItems) || [];
  const item = items.find((li) => li.productId === productId);
  if (!item) return null;
  const expires = item.expiryTime ? new Date(item.expiryTime) : null;
  let status = GOOGLE_STATE[data.subscriptionState] || 'expired'; // unknown state: fail closed
  if (['active', 'cancelled', 'on_hold'].includes(status) && (!expires || expires.getTime() <= now)) status = 'expired';
  return {
    platform: 'android',
    productId,
    status,
    autoRenew: !!(item.autoRenewingPlan && item.autoRenewingPlan.autoRenewEnabled),
    expiresAt: expires ? expires.toISOString() : null,
    latestRef: data.latestOrderId || null,
    acknowledged: data.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    test: !!data.testPurchase,
    basePlanId: (item.offerDetails && item.offerDetails.basePlanId) || null,
    signedAt: new Date(now).toISOString(),
  };
}

/**
 * Real check of one Play subscription: fetch → must match productId → acknowledge when Google still waits for it.
 * An acknowledge that fails is retried by the cron (the purchase is granted now, Google refunds only after 3 days).
 */
export async function verifyGoogleSubscription(env, { productId, purchaseToken }, { fetchFn = fetch, now = Date.now() } = {}) {
  if (!playConfigured(env)) throw paymentsNotConfigured();
  const data = await getPlaySubscription(env, { purchaseToken }, { fetchFn, now });
  const snap = data ? googleSnapshot(data, productId, now) : null;
  if (!snap) throw new ApiError(402, 'PURCHASE_NOT_VERIFIED', 'The store could not confirm this purchase');
  snap.storeRef = purchaseToken;
  if (!snap.acknowledged && ['active', 'cancelled'].includes(snap.status)) {
    try { await acknowledgePlaySubscription(env, { productId, purchaseToken }, { fetchFn, now }); snap.acknowledged = true; } catch (e) { console.error('play acknowledge failed', e && e.message); }
  }
  return snap;
}
