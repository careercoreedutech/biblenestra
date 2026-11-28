// TRAINING VIDEOS (client round 5, items 2 and 14): the catalogue, the URL rule (a video or materials URL is returned
// only with an unlock row), ad unlocks through the rewarded-ad path (purpose 'training:<id>', each transaction counted
// once), fee unlocks through Paystack (kind 'training', granted once), the admin API, and the pure validation helpers.
// Runs the real app against the local test database and the fake Paystack (no network, no money).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from '../dev/local-env.mjs';
import { makeFakePaystack } from '../dev/fake-paystack.mjs';
import { q, one } from '../src/lib/db.js';
import { settlePayment } from '../src/lib/paystackCheckout.js';
import { applyAdReward } from '../src/routes/rewards.js';
import {
  cleanVideo, videoCard, videoDetail, unlockOptions, assertFeeCheckout, TRAINING_PURPOSE, UNLOCK_MODES,
} from '../src/lib/training.js';
import { TRAINING_ADMIN_SCRIPT } from '../src/lib/trainingAdminPage.js';

const SECRET = 'sk_test_training_secret';
let env; let fake; const app = createApp();
before(async () => {
  const f = makeFakePaystack();
  fake = f.fake;
  env = {
    __db: await makeDb(null), MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', PAYSTACK_SECRET_KEY: SECRET,
    __paystackFetch: f.fetchFn, __paystackFake: f.fake,
  };
});
async function call(user, method, path, body) {
  const h = {};
  if (user) h['X-Dev-User'] = user;
  let b;
  if (body !== undefined) { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await app.fetch(new Request(`http://api.test${path}`, { method, headers: h, body: b, redirect: 'manual' }), env);
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch (e) { json = text; }
  return { status: res.status, json };
}
const ids = {};
const V = {}; // video ids by key
const URLS = {
  ad: 'https://training.example.org/videos/ad-course.mp4',
  fee: 'https://training.example.org/videos/fee-course.mp4',
  free: 'https://training.example.org/videos/free-course.mp4',
  adOnly: 'https://training.example.org/videos/ad-only.mp4',
  hidden: 'https://training.example.org/videos/hidden.mp4',
};
const MATERIALS = 'https://training.example.org/materials/ad-course.pdf';

// ---------- pure helpers ----------

test('validation: https links, modes, fee rules and the ad count', () => {
  const base = { title: 'Preaching basics', videoUrl: URLS.ad, unlockMode: 'ad', adsRequired: 2, fee: 0 };
  const ok = cleanVideo(base, null);
  assert.equal(ok.status, 'draft'); assert.equal(ok.currency, 'NGN'); assert.equal(ok.feeMinor, 0); assert.equal(ok.category, 'General');
  assert.throws(() => cleanVideo({ ...base, videoUrl: 'http://insecure.example.org/a.mp4' }, null), (e) => e.code === 'BAD_URL');
  assert.throws(() => cleanVideo({ ...base, thumbnailUrl: 'javascript:alert(1)' }, null), (e) => e.code === 'BAD_URL');
  assert.throws(() => cleanVideo({ ...base, unlockMode: 'coins' }, null), (e) => e.code === 'BAD_MODE');
  assert.throws(() => cleanVideo({ ...base, adsRequired: 11 }, null), (e) => e.code === 'BAD_FIELD');
  assert.throws(() => cleanVideo({ ...base, adsRequired: 0 }, null), (e) => e.code === 'BAD_FIELD');
  assert.throws(() => cleanVideo({ ...base, unlockMode: 'fee', fee: 0 }, null), (e) => e.code === 'FEE_REQUIRED');
  assert.throws(() => cleanVideo({ ...base, unlockMode: 'ad_or_fee', fee: 0 }, null), (e) => e.code === 'FEE_REQUIRED');
  assert.throws(() => cleanVideo({ ...base, status: 'live' }, null), (e) => e.code === 'BAD_STATUS');
  assert.throws(() => cleanVideo({ ...base, currency: 'naira' }, null), (e) => e.code === 'BAD_CURRENCY');
  const fee = cleanVideo({ ...base, unlockMode: 'ad_or_fee', fee: 2500.5, currency: 'ngn' }, null);
  assert.equal(fee.feeMinor, 250050); assert.equal(fee.currency, 'NGN');
  // an edit keeps what it does not change
  const edited = cleanVideo({ status: 'published' }, { ...ok, videoUrl: URLS.ad, title: 'Preaching basics', feeMinor: 0 });
  assert.equal(edited.status, 'published'); assert.equal(edited.title, 'Preaching basics');
  assert.deepEqual(UNLOCK_MODES, ['free', 'ad', 'fee', 'ad_or_fee']);
});

test('the card never carries a URL; the detail carries URLs only when unlocked', () => {
  const v = { id: 'v1', title: 'T', description: '', category: 'General', thumbnailUrl: null, videoUrl: URLS.fee, durationSec: 600,
    materialsUrl: MATERIALS, unlockMode: 'fee', adsRequired: 1, feeMinor: 250000, currency: 'NGN', sortOrder: 0 };
  const card = videoCard(v, { unlockSource: null, adsWatched: 0 });
  assert.ok(!JSON.stringify(card).includes(URLS.fee)); assert.ok(!JSON.stringify(card).includes('materialsUrl'));
  assert.match(card.displayFee, /^₦2,500$/);
  const locked = videoDetail(v, { unlockSource: null });
  assert.equal(locked.videoUrl, undefined); assert.equal(locked.materialsUrl, undefined);
  assert.equal(locked.options.fee.available, true); assert.equal(locked.options.ad.available, false);
  const open = videoDetail(v, { unlockSource: 'fee' });
  assert.equal(open.videoUrl, URLS.fee); assert.equal(open.materialsUrl, MATERIALS);
  assert.equal(open.unlocked, true);
  const both = unlockOptions({ ...v, unlockMode: 'ad_or_fee', adsRequired: 3, id: 'v9' }, { adsWatched: 5 });
  assert.equal(both.ad.available, true); assert.equal(both.ad.adsWatched, 3); assert.equal(both.ad.purpose, `${TRAINING_PURPOSE}v9`);
  assert.throws(() => assertFeeCheckout(v, 'ad'), (e) => e.code === 'ALREADY_UNLOCKED');
  assert.throws(() => assertFeeCheckout({ ...v, unlockMode: 'ad' }, null), (e) => e.code === 'NOT_FEE_UNLOCK');
});

test('the admin tab script is a plain string (no backticks, dollar-braces or backslashes inside)', () => {
  const body = TRAINING_ADMIN_SCRIPT.slice(1, -1);
  assert.ok(!body.includes('${'));
  assert.ok(!body.includes('\\'));
  assert.ok(body.includes("registerAdminTab('Training videos'"));
});

// ---------- the app ----------

test('setup: admin and two members', async () => {
  for (const u of ['boss', 'ann', 'ben']) ids[u] = (await call(u, 'GET', '/me')).json.id;
  await q(env, `UPDATE users SET role = 'admin' WHERE id = $1`, [ids.boss]);
});

test('empty library: no videos yet, nothing leaks', async () => {
  const r = await call('ann', 'GET', '/training/videos');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.items, []);
});

test('admin API: only admins write; create starts as a draft and is not shown in the app', async () => {
  const body = { title: 'Ad course', description: 'Watch two ads to unlock', category: 'Preaching', videoUrl: URLS.ad,
    materialsUrl: MATERIALS, thumbnailUrl: 'https://training.example.org/thumbs/ad.jpg', durationSec: 900, unlockMode: 'ad_or_fee',
    adsRequired: 2, fee: 2500, currency: 'NGN', sortOrder: 1 };
  assert.equal((await call('ann', 'POST', '/admin/api/training/videos', body)).status, 403);
  const made = await call('boss', 'POST', '/admin/api/training/videos', body);
  assert.equal(made.status, 201, JSON.stringify(made.json));
  V.ad = made.json.item.id;
  assert.equal(made.json.item.status, 'draft');
  assert.equal(made.json.item.fee, 2500);
  assert.deepEqual((await call('ann', 'GET', '/training/videos')).json.items, []);
  assert.equal((await call('ann', 'GET', `/training/videos/${V.ad}`)).status, 404);
  const bad = await call('boss', 'POST', '/admin/api/training/videos', { ...body, videoUrl: 'http://plain.example.org/a.mp4' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'BAD_URL');
});

test('admin creates the other kinds and publishes them', async () => {
  const mk = async (key, extra) => {
    const r = await call('boss', 'POST', '/admin/api/training/videos', { title: key, videoUrl: URLS[key], ...extra });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    V[key] = r.json.item.id;
  };
  await mk('fee', { unlockMode: 'fee', fee: 1500, sortOrder: 2 });
  await mk('free', { unlockMode: 'free', sortOrder: 3 });
  await mk('adOnly', { unlockMode: 'ad', adsRequired: 1, sortOrder: 4 });
  await mk('hidden', { unlockMode: 'free', status: 'published', sortOrder: 5 });
  for (const k of ['ad', 'fee', 'free', 'adOnly']) {
    const r = await call('boss', 'PUT', `/admin/api/training/videos/${V[k]}`, { status: 'published' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.item.status, 'published');
  }
  assert.equal((await call('boss', 'PUT', `/admin/api/training/videos/${V.hidden}`, { status: 'hidden' })).json.item.status, 'hidden');
  assert.equal((await call('boss', 'PUT', `/admin/api/training/videos/${V.ad}`, { status: 'published' })).status, 200);
  const bad = await call('boss', 'PUT', `/admin/api/training/videos/${V.ad}`, { unlockMode: 'fee', fee: 0 });
  assert.equal(bad.json.code, 'FEE_REQUIRED');
});

test('the list has no URLs, shows the free video open, the hidden one absent', async () => {
  const r = await call('ann', 'GET', '/training/videos');
  const text = JSON.stringify(r.json);
  for (const u of Object.values(URLS)) assert.ok(!text.includes(u), `leaked ${u}`);
  assert.ok(!text.includes(MATERIALS));
  const titles = r.json.items.map((x) => x.title);
  assert.deepEqual(titles, ['Ad course', 'fee', 'free', 'adOnly']);
  const free = r.json.items.find((x) => x.title === 'free');
  assert.equal(free.unlocked, true); assert.equal(free.unlockSource, 'free');
  const ad = r.json.items.find((x) => x.title === 'Ad course');
  assert.equal(ad.unlocked, false); assert.equal(ad.adsRequired, 2); assert.match(ad.displayFee, /^₦2,500$/);
});

test('detail is locked for ann: no URLs, the ad and fee options are offered', async () => {
  const r = await call('ann', 'GET', `/training/videos/${V.ad}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.videoUrl, undefined); assert.equal(r.json.materialsUrl, undefined);
  assert.ok(!JSON.stringify(r.json).includes(URLS.ad));
  assert.equal(r.json.options.ad.available, true); assert.equal(r.json.options.ad.adsRequired, 2); assert.equal(r.json.options.ad.adsWatched, 0);
  assert.equal(r.json.options.fee.available, true); assert.equal(r.json.options.fee.feeMinor, 250000);
  assert.equal(typeof r.json.options.fee.method.available, 'boolean');
});

test('ads: each transaction counts once, the second ad unlocks; the URLs appear only then', async () => {
  const one1 = await applyAdReward(env, ids.ann, `${TRAINING_PURPOSE}${V.ad}`, { transactionId: 'tx-ann-1', verified: true });
  assert.equal(one1.credited, true); assert.equal(one1.adsWatched, 1); assert.equal(one1.trainingUnlocked, false);
  const dup = await applyAdReward(env, ids.ann, `${TRAINING_PURPOSE}${V.ad}`, { transactionId: 'tx-ann-1', verified: true });
  assert.equal(dup.duplicate, true); assert.equal(dup.adsWatched, 1);
  const still = await call('ann', 'GET', `/training/videos/${V.ad}`);
  assert.equal(still.json.videoUrl, undefined);
  assert.equal(still.json.options.ad.adsWatched, 1);
  const two = await applyAdReward(env, ids.ann, `${TRAINING_PURPOSE}${V.ad}`, { transactionId: 'tx-ann-2', verified: true });
  assert.equal(two.trainingUnlocked, true); assert.equal(two.adsWatched, 2);
  const open = await call('ann', 'GET', `/training/videos/${V.ad}`);
  assert.equal(open.json.videoUrl, URLS.ad);
  assert.equal(open.json.materialsUrl, MATERIALS);
  assert.equal(open.json.unlocked, true); assert.equal(open.json.unlockSource, 'ad');
  assert.equal(open.json.options.ad.available, false); assert.equal(open.json.options.fee.available, false);
  // a third ad after the unlock changes nothing
  const extra = await applyAdReward(env, ids.ann, `${TRAINING_PURPOSE}${V.ad}`, { transactionId: 'tx-ann-3', verified: true });
  assert.equal(extra.trainingUnlocked, true);
  assert.equal((await q(env, 'SELECT count(*)::int AS n FROM training_unlocks WHERE user_id = $1 AND video_id = $2', [ids.ann, V.ad]))[0].n, 1);
});

test('ads for a fee-only, hidden or unknown video are ignored, never credited', async () => {
  const feeOnly = await applyAdReward(env, ids.ann, `${TRAINING_PURPOSE}${V.fee}`, { transactionId: 'tx-fee-ad', verified: true });
  assert.equal(feeOnly.ignored, true);
  const hid = await applyAdReward(env, ids.ann, `${TRAINING_PURPOSE}${V.hidden}`, { transactionId: 'tx-hid-ad', verified: true });
  assert.equal(hid.ignored, true);
  const junk = await applyAdReward(env, ids.ann, `${TRAINING_PURPOSE}not-a-uuid`, { transactionId: 'tx-junk', verified: true });
  assert.equal(junk.ignored, true);
  assert.equal((await call('ann', 'GET', `/training/videos/${V.fee}`)).json.videoUrl, undefined);
});

test('unlock-ad (dev claim) needs ADS_CLIENT_CLAIM and an ad route', async () => {
  assert.equal((await call('ben', 'POST', `/training/videos/${V.adOnly}/unlock-ad`, {})).json.code, 'SSV_REQUIRED');
  env.ADS_CLIENT_CLAIM = 'true';
  try {
    const feeOnly = await call('ben', 'POST', `/training/videos/${V.fee}/unlock-ad`, {});
    assert.equal(feeOnly.status, 409); assert.equal(feeOnly.json.code, 'NO_AD_ROUTE');
    const r = await call('ben', 'POST', `/training/videos/${V.adOnly}/unlock-ad`, {});
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.videoUrl, URLS.adOnly); assert.equal(r.json.unlockSource, 'ad');
  } finally { delete env.ADS_CLIENT_CLAIM; }
});

test('free video: the detail writes the unlock row and returns the URL to everyone signed in', async () => {
  const r = await call('ben', 'GET', `/training/videos/${V.free}`);
  assert.equal(r.json.videoUrl, URLS.free); assert.equal(r.json.unlockSource, 'free');
  const rows = await q(env, 'SELECT source FROM training_unlocks WHERE user_id = $1 AND video_id = $2', [ids.ben, V.free]);
  assert.deepEqual(rows.map((x) => x.source), ['free']);
});

test('fee: checkout for a fee video, paid on Paystack, granted once; a repeat settle changes nothing', async () => {
  const co = await call('ben', 'POST', `/training/videos/${V.fee}/unlock-fee`, { email: 'ben@example.com' });
  assert.equal(co.status, 201, JSON.stringify(co.json));
  const ref = co.json.checkout.reference;
  assert.match(co.json.checkout.url, /\/pay\/paystack\/fake\//);
  assert.equal(fake.get(ref).amount, 150000);
  const row = await one(env, 'SELECT kind, target_id, status FROM paystack_payments WHERE reference = $1', [ref]);
  assert.equal(row.kind, 'training'); assert.equal(row.target_id, V.fee);
  // before paying, the detail stays locked
  assert.equal((await call('ben', 'GET', `/training/videos/${V.fee}`)).json.videoUrl, undefined);
  // pay on the fake page, then the app's poll confirms it
  const paid = await call(null, 'GET', `/pay/paystack/fake/${ref}/pay?channel=card`);
  assert.ok(paid.status === 302 || paid.status === 200, `pay redirect ${paid.status}`);
  await q(env, `UPDATE paystack_payments SET created_at = now() - interval '10 seconds' WHERE reference = $1`, [ref]); // the poll re-verifies payments older than 3 s
  const poll = await call('ben', 'GET', `/payments/paystack/${ref}`);
  assert.equal(poll.json.payment.status, 'success');
  const open = await call('ben', 'GET', `/training/videos/${V.fee}`);
  assert.equal(open.json.videoUrl, URLS.fee); assert.equal(open.json.unlockSource, 'fee');
  // a second settle of the same payment grants nothing new
  const again = await settlePayment(env, ref);
  assert.equal(again.granted, false);
  const n = await q(env, 'SELECT count(*)::int AS n FROM training_unlocks WHERE user_id = $1 AND video_id = $2', [ids.ben, V.fee]);
  assert.equal(n[0].n, 1);
});

test('fee checkout is refused when the video is already unlocked or is ad only', async () => {
  const already = await call('ben', 'POST', `/training/videos/${V.fee}/unlock-fee`, { email: 'ben@example.com' });
  assert.equal(already.status, 409); assert.equal(already.json.code, 'ALREADY_UNLOCKED');
  const adOnly = await call('ann', 'POST', `/training/videos/${V.adOnly}/unlock-fee`, { email: 'ann@example.com' });
  assert.equal(adOnly.status, 409); assert.equal(adOnly.json.code, 'NOT_FEE_UNLOCK');
  const hidden = await call('ann', 'POST', `/training/videos/${V.hidden}/unlock-fee`, { email: 'ann@example.com' });
  assert.equal(hidden.status, 404);
});


test('admin list shows unlock counts by source and paid checkouts', async () => {
  const r = await call('boss', 'GET', '/admin/api/training/videos');
  assert.equal(r.status, 200);
  const byTitle = Object.fromEntries(r.json.items.map((x) => [x.id, x]));
  assert.equal(byTitle[V.ad].unlocks.ad, 1);
  assert.equal(byTitle[V.fee].unlocks.fee, 1);
  assert.equal(byTitle[V.fee].paidCount, 1);
  assert.equal(byTitle[V.free].unlocks.free, 1);
  assert.equal(byTitle[V.adOnly].unlocks.ad, 1);
  assert.equal(byTitle[V.hidden].status, 'hidden');
  assert.equal((await call('ann', 'GET', '/admin/api/training/videos')).status, 403);
});

test('the paystack kind list accepts training and still accepts the old kinds', async () => {
  const rows = await q(env, `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'paystack_payments_kind_check'`);
  assert.equal(rows.length, 1);
  assert.match(rows[0].def, /training/); assert.match(rows[0].def, /creator_plan/); assert.match(rows[0].def, /membership_fee/);
});
