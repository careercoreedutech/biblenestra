// BIBLENESTRA PLUS ON THE STORES — HTTP. Library: lib/plusStore.js (see there for the flow).
//
// Signed in:
//   POST /plus/store/verify { platform: 'android'|'ios', productId, purchaseToken | signedTransaction }
//                                              → { subscription, premium, premiumUntil }   (idempotent per store reference)
// Public, called by the stores (mounted before the auth middleware in index.js):
//   POST /webhooks/plus/google?token=…         Google Play real-time developer notifications (Pub/Sub push). The token
//                                              must equal the PLUS_RTDN_TOKEN secret; Pub/Sub's push URL carries it.
//   POST /webhooks/plus/apple                  App Store Server Notifications V2 ({ signedPayload }), verified against Apple's chain.
import { Hono } from 'hono';
import { one } from '../lib/db.js';
import { ApiError, body } from '../lib/http.js';
import { rateLimit } from '../lib/wallet.js';
import { storeEnabled, verifyAndGrant, handleGoogleRtdn, handleAppleNotification, storeSubShape } from '../lib/plusStore.js';

const sameText = (a, b) => {
  const x = String(a || ''); const y = String(b || '');
  if (!x || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
};

export const plusStorePublic = new Hono();

plusStorePublic.post('/webhooks/plus/google', async (c) => {
  if (!c.env.PLUS_RTDN_TOKEN) throw new ApiError(503, 'NOT_CONFIGURED', 'Google notifications are not set up yet');
  if (!sameText(c.req.query('token'), c.env.PLUS_RTDN_TOKEN)) return c.json({ error: 'Forbidden', code: 'FORBIDDEN' }, 403);
  const r = await handleGoogleRtdn(c.env, await body(c));
  return c.json({ ok: true, ...r });
});

plusStorePublic.post('/webhooks/plus/apple', async (c) => {
  const r = await handleAppleNotification(c.env, await body(c));
  return c.json({ ok: true, ...r });
});

export const plusStoreApp = new Hono();

plusStoreApp.post('/plus/store/verify', async (c) => {
  const me = c.get('user');
  await rateLimit(c.env, `plus_store_verify:${me.id}`, 20, 60);
  const b = await body(c);
  const platform = String(b.platform || '');
  if (platform !== 'android' && platform !== 'ios') throw new ApiError(400, 'BAD_PLATFORM', 'platform must be "android" or "ios"');
  if (!storeEnabled(c.env, platform)) throw new ApiError(503, 'STORE_NOT_CONFIGURED', 'BibleNestra Plus subscriptions open soon. You haven’t been charged.');
  const longest = Math.max(String(b.purchaseToken || '').length, String(b.signedTransaction || '').length);
  if (longest > 20000) throw new ApiError(400, 'BAD_PURCHASE', 'The purchase receipt is too long');
  const row = await verifyAndGrant(c.env, me.id, {
    platform,
    productId: String(b.productId || ''),
    purchaseToken: b.purchaseToken ? String(b.purchaseToken) : null,
    signedTransaction: b.signedTransaction ? String(b.signedTransaction) : null,
  });
  const u = await one(c.env, 'SELECT premium, premium_until FROM users WHERE id = $1', [me.id]);
  return c.json({
    subscription: storeSubShape(c.env, row),
    premium: !!(u && u.premium && (!u.premium_until || new Date(u.premium_until) > new Date())),
    premiumUntil: u && u.premium_until ? new Date(u.premium_until).toISOString() : null,
  });
});
