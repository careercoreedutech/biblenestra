// BIBLENESTRA PLUS ON THE STORES. Client decision (29 Nov): Plus is sold ONLY through Google Play Billing (Android) and
// Apple In-App Purchase (iPhone). Paystack is not used for Plus any more (routes/paystack.js answers 409 for checkout);
// Paystack Plus subscribers keep their access until it expires.
//
// Flow:
//   1. The app buys a plan with react-native-iap and sends the receipt: POST /plus/store/verify (routes/plusStore.js).
//   2. verifyStorePurchase() checks it with the store (Google: subscriptionsv2.get + acknowledge; Apple: the signed
//      StoreKit 2 transaction, plus the App Store Server API when its keys are set).
//   3. applyStoreSnapshot() writes plus_store_subscriptions (one row per purchase token / original transaction id),
//      an audit row in plus_store_events, and mirrors access onto users.premium / premium_until (what GET /me reads).
//   4. Renewals and cancellations come from Google RTDN (Pub/Sub push), Apple App Store Server Notifications V2, and a
//      cron re-check (runPlusStoreCron, every 15 minutes). Every path re-reads the store, so order does not matter.
//
// Test hooks (tests only): env.__plusGoogleVerifier(env, { productId, purchaseToken }) and
// env.__plusAppleVerifier(env, { productId, signedTransaction } | { productId, originalTransactionId }) return the
// snapshot shape below. Nothing in the tests calls Google or Apple.
import { q, one } from './db.js';
import { ApiError, bad } from './http.js';
import { getConfig, registerConfig } from './wallet.js';
import { verifyGoogleSubscription, playConfigured, paymentsNotConfigured } from './play.js';
import {
  verifyAppleJws, fetchAppleSubscription, appleSnapshot, appleApiConfigured, appleBundleConfigured, rootsFor,
} from './apple.js';

export const PLUS_PLANS = [
  { id: 'weekly', label: 'Weekly', interval: 'week', perText: 'a week' },
  { id: 'monthly', label: 'Monthly', interval: 'month', perText: 'a month' },
  { id: 'yearly', label: 'Yearly', interval: 'year', perText: 'a year' },
];
const DEFAULT_PRODUCTS = { weekly: 'bn_plus_weekly', monthly: 'bn_plus_monthly', yearly: 'bn_plus_yearly' };
const SKU_RE = /^[a-z0-9_.]{3,100}$/;
// Admins can change these in Admin > Wallets & payments > Settings without an app release (GET /plus returns them).
registerConfig('plus_store_products', DEFAULT_PRODUCTS, (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(DEFAULT_PRODUCTS).every((k) => SKU_RE.test(String(v[k] || ''))));
registerConfig('plus_trial_days', 3, (v) => Number.isInteger(v) && v >= 0 && v <= 30);

const iso = (d) => (d ? new Date(d).toISOString() : null);
const ACCESS = ['active', 'cancelled'];
const LIVE = ['active', 'cancelled', 'on_hold', 'pending'];

// ─── config ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function plusStoreProducts(env) {
  const cfg = await getConfig(env);
  return { ...DEFAULT_PRODUCTS, ...(cfg.plus_store_products || {}) };
}
export function planIdForProduct(products, productId) {
  return Object.keys(products).find((k) => products[k] === productId) || null;
}
/** Can this platform buy through its store on this server? (Android: Play keys; iOS: the bundle id) */
export function storeEnabled(env, platform) {
  if (platform === 'android') return playConfigured(env) || typeof env.__plusGoogleVerifier === 'function';
  if (platform === 'ios') return appleBundleConfigured(env) || typeof env.__plusAppleVerifier === 'function';
  return false;
}
export async function storePlans(env) {
  const products = await plusStoreProducts(env);
  const cfg = await getConfig(env);
  return PLUS_PLANS.map((p) => ({ id: p.id, label: p.label, interval: p.interval, perText: p.perText, productId: products[p.id], trialDays: Number(cfg.plus_trial_days) || 0 }));
}

// ─── shapes ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export function storeManageUrl(env, row) {
  if (!row) return null;
  if (row.platform === 'ios') return 'https://apps.apple.com/account/subscriptions';
  const pkg = env.GOOGLE_PLAY_PACKAGE_NAME || '';
  return `https://play.google.com/store/account/subscriptions?sku=${encodeURIComponent(row.product_id)}&package=${encodeURIComponent(pkg)}`;
}
export function storeSubShape(env, row, now = Date.now()) {
  if (!row) return null;
  const until = row.expires_at ? new Date(row.expires_at) : null;
  const hasAccess = ACCESS.includes(row.status) && !!until && until.getTime() > now;
  return {
    id: row.id, platform: row.platform, provider: row.platform === 'ios' ? 'apple' : 'play',
    planId: row.plan_id, productId: row.product_id, status: row.status, test: !!row.test,
    autoRenew: row.status === 'active' && !!row.auto_renew, inTrial: !!row.in_trial,
    hasAccess, accessUntil: hasAccess ? iso(until) : null,
    renewsOn: hasAccess && row.status === 'active' && row.auto_renew ? iso(until) : null,
    manageUrl: storeManageUrl(env, row),
  };
}

// ─── lookups ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export const liveStoreSub = (env, userId) => one(env, `SELECT * FROM plus_store_subscriptions WHERE user_id = $1 AND status = ANY($2::text[])
  ORDER BY (status = ANY($3::text[])) DESC, expires_at DESC NULLS LAST, created_at DESC LIMIT 1`, [userId, LIVE, ACCESS]);
const rowFor = (env, platform, storeRef) => one(env, 'SELECT * FROM plus_store_subscriptions WHERE platform = $1 AND store_ref = $2', [platform, String(storeRef)]);

/** GET /plus → the store part: which plans, whether this platform buys through its store, my store subscription. */
export async function plusStoreState(env, userId, platform = null) {
  const live = await liveStoreSub(env, userId);
  return {
    platform,
    available: storeEnabled(env, platform),
    configured: { android: playConfigured(env), ios: appleBundleConfigured(env) },
    plans: await storePlans(env),
    subscription: storeSubShape(env, live),
  };
}

// ─── verify (the app's receipt) ──────────────────────────────────────────────────────────────────────────────────────
const notVerified = () => { throw new ApiError(402, 'PURCHASE_NOT_VERIFIED', 'The store could not confirm this purchase'); };
const badSignature = () => { throw new ApiError(400, 'BAD_SIGNATURE', 'Notification not verified'); };

async function appleTransaction(env, { productId, signedTransaction, now }) {
  if (!appleBundleConfigured(env)) throw paymentsNotConfigured();
  const tx = await verifyAppleJws(signedTransaction, { roots: rootsFor(env) }).catch(notVerified);
  if (tx.bundleId !== env.APPLE_BUNDLE_ID) throw new ApiError(402, 'PURCHASE_NOT_VERIFIED', 'This purchase belongs to another app');
  if (tx.productId !== productId) throw new ApiError(402, 'PURCHASE_NOT_VERIFIED', 'This purchase is for another plan');
  if (appleApiConfigured(env)) {
    try {
      const fresh = await fetchAppleSubscription(env, tx.originalTransactionId, { fetchFn: env.__appleFetch || fetch });
      if (fresh) return appleSnapshot(fresh.transaction, fresh.renewal, now);
    } catch (e) { console.error('apple status refresh failed', e && e.message); }
  }
  return appleSnapshot(tx, {}, now);
}

/** Checks one purchase with the store. → snapshot { platform, storeRef, productId, status, expiresAt, autoRenew, ... }. */
export async function verifyStorePurchase(env, { platform, productId, purchaseToken, signedTransaction, now = Date.now() }) {
  if (!productId) throw bad('productId is required', 'BAD_PURCHASE');
  if (!planIdForProduct(await plusStoreProducts(env), productId)) throw bad('This is not a BibleNestra Plus product', 'BAD_PRODUCT');
  if (platform === 'android') {
    if (!purchaseToken) throw bad('purchaseToken is required', 'BAD_PURCHASE');
    const snap = typeof env.__plusGoogleVerifier === 'function'
      ? await env.__plusGoogleVerifier(env, { productId, purchaseToken })
      : await verifyGoogleSubscription(env, { productId, purchaseToken }, { now });
    return withRef(snap, 'android', productId, String(purchaseToken));
  }
  if (platform === 'ios') {
    if (!signedTransaction) throw bad('signedTransaction is required', 'BAD_PURCHASE');
    const snap = typeof env.__plusAppleVerifier === 'function'
      ? await env.__plusAppleVerifier(env, { productId, signedTransaction })
      : await appleTransaction(env, { productId, signedTransaction, now });
    return withRef(snap, 'ios', productId, snap && snap.storeRef);
  }
  throw bad('platform must be "android" or "ios"', 'BAD_PLATFORM');
}

/** A snapshot always names its platform, product and store reference (the ones we asked about), whatever the checker returned. */
function withRef(snap, platform, productId, storeRef) {
  if (!snap || (snap.productId && snap.productId !== productId)) notVerified();
  return { ...snap, platform, productId, storeRef: String(storeRef || '') };
}

// ─── apply (idempotent) ──────────────────────────────────────────────────────────────────────────────────────────────
async function recordEvent(env, { provider, eventId = null, storeRef = null, kind, status = null, payload = {} }) {
  await q(env, `INSERT INTO plus_store_events (provider, event_id, store_ref, kind, status, payload) VALUES ($1,$2,$3,$4,$5,$6::jsonb)
    ON CONFLICT (provider, event_id) WHERE event_id IS NOT NULL DO NOTHING`, [provider, eventId, storeRef, kind, status, JSON.stringify(payload)]);
}
async function seenEvent(env, provider, eventId) {
  return eventId ? !!(await one(env, 'SELECT 1 AS x FROM plus_store_events WHERE provider = $1 AND event_id = $2', [provider, String(eventId)])) : false;
}

/** Mirrors store access onto users.premium / premium_until (the same columns Paystack Plus uses). */
async function syncPremium(env, row) {
  const until = row.expires_at ? new Date(row.expires_at) : null;
  if (until && ACCESS.includes(row.status) && until.getTime() > Date.now()) {
    await q(env, `UPDATE users SET premium = true, premium_until = CASE WHEN premium AND premium_until IS NULL THEN NULL
      ELSE GREATEST(COALESCE(premium_until, $2::timestamptz), $2::timestamptz) END WHERE id = $1`, [row.user_id, until.toISOString()]);
  } else if (['refunded', 'on_hold'].includes(row.status)) {
    // access from this purchase ends now. Another running purchase (a store row or a Paystack Plus period) keeps its own end.
    const other = await one(env, `SELECT GREATEST(
        (SELECT max(expires_at) FROM plus_store_subscriptions WHERE user_id = $1 AND id <> $2 AND status = ANY($3::text[]) AND expires_at > now()),
        (SELECT max(current_period_end) FROM plus_subscriptions WHERE user_id = $1 AND status IN ('active','cancelled','past_due') AND current_period_end > now())
      ) AS until`, [row.user_id, row.id, ACCESS]);
    const keep = other && other.until ? new Date(other.until).toISOString() : null;
    await q(env, `UPDATE users SET premium_until = COALESCE($2::timestamptz, now()) WHERE id = $1 AND premium_until IS NOT NULL AND premium_until > now()`, [row.user_id, keep]);
  }
}

/**
 * Writes a checked snapshot. userId is set by the app's verify call (a new purchase). Notifications and the cron pass
 * none and use the row that already exists; an unknown purchase from a notification is recorded and ignored.
 * Only a newer snapshot overwrites a row (signed_at), so a late retry never rolls access back.
 */
export async function applyStoreSnapshot(env, { userId = null, snap, eventId = null, kind = 'verify', now = Date.now() }) {
  const plan = planIdForProduct(await plusStoreProducts(env), snap.productId);
  const existing = await rowFor(env, snap.platform, snap.storeRef);
  if (existing && userId && existing.user_id !== userId) throw new ApiError(409, 'PURCHASE_LINKED_ELSEWHERE', 'This store purchase is already linked to another BibleNestra account');
  if (!existing && !userId) {
    await recordEvent(env, { provider: snap.platform === 'ios' ? 'apple' : 'play', eventId, storeRef: snap.storeRef, kind, status: 'ignored', payload: { productId: snap.productId } });
    return null;
  }
  if (!plan) {
    await recordEvent(env, { provider: snap.platform === 'ios' ? 'apple' : 'play', eventId, storeRef: snap.storeRef, kind, status: 'ignored', payload: { productId: snap.productId, reason: 'unknown product' } });
    return existing;
  }
  const signedAt = snap.signedAt || new Date(now).toISOString();
  const row = await one(env, `INSERT INTO plus_store_subscriptions (user_id, platform, store_ref, product_id, plan_id, status, auto_renew, expires_at, latest_ref,
      environment, in_trial, acknowledged, test, signed_at, last_checked_at, raw)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now(),$15::jsonb)
    ON CONFLICT (platform, store_ref) DO UPDATE SET product_id = EXCLUDED.product_id, plan_id = EXCLUDED.plan_id, status = EXCLUDED.status,
      auto_renew = EXCLUDED.auto_renew, expires_at = EXCLUDED.expires_at, latest_ref = EXCLUDED.latest_ref, environment = EXCLUDED.environment,
      in_trial = EXCLUDED.in_trial, acknowledged = plus_store_subscriptions.acknowledged OR EXCLUDED.acknowledged, test = EXCLUDED.test,
      signed_at = EXCLUDED.signed_at, last_checked_at = now(), updated_at = now()
      WHERE plus_store_subscriptions.signed_at <= EXCLUDED.signed_at
    RETURNING *`,
  [existing ? existing.user_id : userId, snap.platform, String(snap.storeRef), snap.productId, plan, snap.status, !!snap.autoRenew, snap.expiresAt || null,
    snap.latestRef || null, snap.environment || null, !!snap.inTrial, !!snap.acknowledged, !!snap.test, signedAt, JSON.stringify({ bundleId: snap.bundleId || null })]);
  const current = row || existing; // a stale snapshot changes nothing
  if (row) await syncPremium(env, row);
  await recordEvent(env, {
    provider: snap.platform === 'ios' ? 'apple' : 'play', eventId, storeRef: snap.storeRef, kind, status: current.status,
    payload: { productId: snap.productId, expiresAt: snap.expiresAt || null, applied: !!row, autoRenew: !!snap.autoRenew },
  });
  return current;
}

// ─── the three ways in: the app, Google RTDN, Apple notifications ───────────────────────────────────────────────────
/** POST /plus/store/verify → { subscription, premium, premiumUntil }. */
export async function verifyAndGrant(env, userId, { platform, productId, purchaseToken, signedTransaction, now = Date.now() }) {
  const snap = await verifyStorePurchase(env, { platform, productId, purchaseToken, signedTransaction, now });
  const row = await applyStoreSnapshot(env, { userId, snap, kind: 'verify', now });
  return row;
}

/** Google RTDN (Pub/Sub push): the notification only says what changed, so the purchase is read again from Google. */
export async function handleGoogleRtdn(env, body, { now = Date.now() } = {}) {
  const msg = body && body.message;
  if (!msg || !msg.data) throw bad('Not a Pub/Sub message', 'BAD_NOTIFICATION');
  const eventId = msg.messageId ? String(msg.messageId) : null;
  if (await seenEvent(env, 'play', eventId)) return { duplicate: true };
  let note;
  try { note = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(String(msg.data)), (c) => c.charCodeAt(0)))); } catch (e) { throw bad('Notification data is not valid', 'BAD_NOTIFICATION'); }
  if (env.GOOGLE_PLAY_PACKAGE_NAME && note.packageName && note.packageName !== env.GOOGLE_PLAY_PACKAGE_NAME) return { ignored: 'other package' };
  const sn = note.subscriptionNotification;
  if (!sn || !sn.purchaseToken) { await recordEvent(env, { provider: 'play', eventId, kind: 'non_subscription', status: 'ignored' }); return { ignored: 'not a subscription' }; }
  const row = await rowFor(env, 'android', sn.purchaseToken);
  if (!row) { await recordEvent(env, { provider: 'play', eventId, storeRef: sn.purchaseToken, kind: `play:${sn.notificationType}`, status: 'ignored', payload: { reason: 'unknown purchase' } }); return { ignored: 'unknown purchase' }; }
  let snap;
  try {
    snap = typeof env.__plusGoogleVerifier === 'function'
      ? await env.__plusGoogleVerifier(env, { productId: row.product_id, purchaseToken: row.store_ref })
      : await verifyGoogleSubscription(env, { productId: row.product_id, purchaseToken: row.store_ref }, { now });
  } catch (e) {
    if (e.code === 'PURCHASE_NOT_VERIFIED') { await recordEvent(env, { provider: 'play', eventId, storeRef: row.store_ref, kind: `play:${sn.notificationType}`, status: 'ignored', payload: { reason: 'not found at Google' } }); return { ignored: 'not found' }; }
    throw e; // Pub/Sub retries a failed push
  }
  const current = await applyStoreSnapshot(env, { snap: withRef(snap, 'android', row.product_id, row.store_ref), eventId, kind: `play:${sn.notificationType}`, now });
  return { status: current && current.status };
}

/** App Store Server Notifications V2: the outer and inner JWS are both verified against Apple's chain. */
export async function handleAppleNotification(env, body, { now = Date.now() } = {}) {
  if (!body || !body.signedPayload) throw bad('signedPayload is required', 'BAD_NOTIFICATION');
  const payload = await verifyAppleJws(body.signedPayload, { roots: rootsFor(env) }).catch(badSignature);
  const eventId = payload.notificationUUID ? String(payload.notificationUUID) : null;
  if (await seenEvent(env, 'apple', eventId)) return { duplicate: true };
  const data = payload.data || {};
  if (!data.signedTransactionInfo) { await recordEvent(env, { provider: 'apple', eventId, kind: `apple:${payload.notificationType}`, status: 'ignored' }); return { ignored: 'no transaction' }; }
  const tx = await verifyAppleJws(data.signedTransactionInfo, { roots: rootsFor(env) }).catch(badSignature);
  if (env.APPLE_BUNDLE_ID && tx.bundleId !== env.APPLE_BUNDLE_ID) { await recordEvent(env, { provider: 'apple', eventId, kind: `apple:${payload.notificationType}`, status: 'ignored', payload: { reason: 'other bundle' } }); return { ignored: 'other bundle' }; }
  const renewal = data.signedRenewalInfo ? await verifyAppleJws(data.signedRenewalInfo, { roots: rootsFor(env) }).catch(badSignature) : {};
  const snap = appleSnapshot(tx, renewal, now);
  const current = await applyStoreSnapshot(env, { snap, eventId, kind: `apple:${payload.notificationType}`, now });
  return { status: current && current.status };
}

// ─── cron: re-check active store subscriptions (works before any notification is configured) ─────────────────────────
/** The store's current answer for a stored row (null when Apple no longer knows the subscription). */
async function refreshSnapshot(env, row, now) {
  if (row.platform === 'android') {
    const snap = typeof env.__plusGoogleVerifier === 'function'
      ? await env.__plusGoogleVerifier(env, { productId: row.product_id, purchaseToken: row.store_ref })
      : await verifyGoogleSubscription(env, { productId: row.product_id, purchaseToken: row.store_ref }, { now });
    return withRef(snap, 'android', row.product_id, row.store_ref);
  }
  if (typeof env.__plusAppleVerifier === 'function') {
    const snap = await env.__plusAppleVerifier(env, { productId: row.product_id, originalTransactionId: row.store_ref });
    return snap ? withRef(snap, 'ios', row.product_id, row.store_ref) : null;
  }
  const fresh = await fetchAppleSubscription(env, row.store_ref, { fetchFn: env.__appleFetch || fetch });
  return fresh ? withRef(appleSnapshot(fresh.transaction, fresh.renewal, now), 'ios', row.product_id, row.store_ref) : null;
}

/** Every 15 minutes (index.js scheduled): the oldest-checked live rows, and rows that expire within two days. */
export async function runPlusStoreCron(env, { now = new Date(), limit = 25 } = {}) {
  const t = now.getTime();
  const rows = await q(env, `SELECT * FROM plus_store_subscriptions WHERE status = ANY($1::text[])
      AND (last_checked_at IS NULL OR last_checked_at < $2 OR (expires_at < $3 AND last_checked_at < $4))
    ORDER BY last_checked_at NULLS FIRST LIMIT $5`,
  [LIVE, new Date(t - 12 * 3600e3).toISOString(), new Date(t + 2 * 86400e3).toISOString(), new Date(t - 30 * 60e3).toISOString(), limit]);
  let refreshed = 0; let failed = 0;
  for (const row of rows) {
    try {
      const snap = await refreshSnapshot(env, row, t);
      if (snap) { await applyStoreSnapshot(env, { snap, kind: 'cron', now: t }); refreshed++; }
      else await q(env, 'UPDATE plus_store_subscriptions SET last_checked_at = $2 WHERE id = $1', [row.id, now.toISOString()]);
    } catch (e) {
      failed++;
      console.error('plus store check failed', row.platform, row.id, e && e.message);
      await q(env, 'UPDATE plus_store_subscriptions SET last_checked_at = $2 WHERE id = $1', [row.id, now.toISOString()]).catch(() => {});
    }
  }
  return { checked: rows.length, refreshed, failed };
}
