// TRAINING VIDEOS (client round 5, items 2 and 14): a library of training videos that the client hosts on its own
// server. The catalogue stores the https URLs only. A video is unlocked for one user in one of four ways, set per video:
//
//   free       everyone who is signed in. The first detail request writes a training_unlocks row (source 'free').
//   ad         the user watches `adsRequired` rewarded ads. Each ad goes through the SSV path (routes/rewards.js), with
//              custom_data 'training:<videoId>'. Each transaction id counts once (training_ad_credits).
//   fee        Paystack checkout (kind 'training', lib/paystackCheckout.js). settlePayment() calls grantTrainingUnlock.
//   ad_or_fee  either of the two above.
//
// The unlock is permanent for that user (no expiry). It is NOT the Watch & Earn system: no Kingdom Coins are paid, and the
// ad only unlocks the video that carried the ad. The server returns videoUrl and materialsUrl ONLY when a
// training_unlocks row exists for the user. Lists never include the URLs. Only published videos are visible to the app.
//
// Money: fees are stored in minor units (kobo for NGN) and checked against Paystack through paystackCheckout.js. There
// are no hard-coded fees: the admin sets each video's fee in the "Training videos" tab.
import { one, q } from './db.js';
import { bad, notFound, ApiError } from './http.js';
import { formatPrice } from './memberships.js';

export const TRAINING_PURPOSE = 'training:';
export const UNLOCK_MODES = ['free', 'ad', 'fee', 'ad_or_fee'];
export const STATUSES = ['draft', 'published', 'hidden'];
export const ADS_MIN = 1;
export const ADS_MAX = 10;
const CURRENCY_RE = /^[A-Z]{3}$/;
const URL_RE = /^https:\/\/[^\s]{4,600}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const modeHasAd = (m) => m === 'ad' || m === 'ad_or_fee';
const modeHasFee = (m) => m === 'fee' || m === 'ad_or_fee';

// ---------- validation (admin input) ----------

function httpsLink(v, field, { required = false, max = 600 } = {}) {
  if (v === undefined) return undefined;
  if (v === null || String(v).trim() === '') {
    if (required) throw bad(`${field} is required`, 'BAD_URL');
    return null;
  }
  const s = String(v).trim();
  if (!URL_RE.test(s) || s.length > max) throw bad(`${field} must be an https link`, 'BAD_URL');
  return s;
}

function intIn(v, lo, hi, field) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${field} must be a whole number from ${lo} to ${hi}`, 'BAD_FIELD');
  return n;
}

/**
 * Validates and merges an admin write. `input` uses camelCase names (see the admin API). `cur` is the stored video in
 * the same camelCase shape (rowToVideo), or null for a new video. Returns the cleaned values, ready for SQL.
 * `fee` is in major units (naira); it is stored as feeMinor (kobo). Pure.
 */
export function cleanVideo(input = {}, cur = null) {
  const has = (k) => input[k] !== undefined;
  const cv = cur || {};
  const title = has('title') ? String(input.title == null ? '' : input.title).trim() : cv.title;
  if (!title || title.length > 120) throw bad('Give the video a title of up to 120 characters', 'BAD_TITLE');
  const description = has('description') ? String(input.description || '').trim() : cv.description || '';
  if (description.length > 2000) throw bad('Description is limited to 2000 characters', 'BAD_TITLE');
  const category = has('category') ? String(input.category || '').trim() || 'General' : cv.category || 'General';
  if (category.length > 40) throw bad('Category is limited to 40 characters', 'BAD_CATEGORY');
  const thumb = has('thumbnailUrl') ? httpsLink(input.thumbnailUrl, 'Thumbnail') : cv.thumbnailUrl ?? null;
  const videoUrl = has('videoUrl') ? httpsLink(input.videoUrl, 'Video link', { required: true }) : cv.videoUrl;
  if (!videoUrl) throw bad('Paste the https link to the hosted video', 'BAD_URL');
  const materials = has('materialsUrl') ? httpsLink(input.materialsUrl, 'Learning materials link') : cv.materialsUrl ?? null;
  const durationSec = has('durationSec') ? intIn(input.durationSec, 0, 86400, 'Duration') : cv.durationSec ?? 0;
  const unlockMode = has('unlockMode') ? String(input.unlockMode) : cv.unlockMode || 'ad_or_fee';
  if (!UNLOCK_MODES.includes(unlockMode)) throw bad('Unlock mode must be free, ad, fee or ad_or_fee', 'BAD_MODE');
  const adsRequired = has('adsRequired') ? intIn(input.adsRequired, ADS_MIN, ADS_MAX, 'Ads required') : cv.adsRequired ?? 1;
  let feeMinor = cv.feeMinor ?? 0;
  if (has('fee')) {
    const major = input.fee === '' || input.fee === null ? 0 : Number(input.fee);
    if (!Number.isFinite(major) || major < 0 || major > 10000000) throw bad('Fee must be a number from 0 to 10,000,000', 'BAD_FEE');
    feeMinor = Math.round(major * 100);
  }
  const currency = has('currency') ? String(input.currency || 'NGN').trim().toUpperCase() : cv.currency || 'NGN';
  if (!CURRENCY_RE.test(currency)) throw bad('Currency must be a three letter code, such as NGN', 'BAD_CURRENCY');
  if (modeHasFee(unlockMode) && feeMinor <= 0) throw bad('Set a fee above zero for fee unlocks, or choose ad only', 'FEE_REQUIRED');
  const status = has('status') ? String(input.status) : cv.status || 'draft';
  if (!STATUSES.includes(status)) throw bad('Status must be draft, published or hidden', 'BAD_STATUS');
  const sortOrder = has('sortOrder') ? intIn(input.sortOrder, -10000, 10000, 'Sort order') : cv.sortOrder ?? 0;
  return {
    title, description, category, thumbnailUrl: thumb, videoUrl, materialsUrl: materials, durationSec, unlockMode,
    adsRequired, feeMinor, currency, status, sortOrder,
  };
}

// ---------- shapes ----------

/** A stored row as camelCase. */
export function rowToVideo(r) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    description: r.description || '',
    category: r.category || 'General',
    thumbnailUrl: r.thumbnail_url || null,
    videoUrl: r.video_url,
    durationSec: Number(r.duration_sec) || 0,
    materialsUrl: r.materials_url || null,
    unlockMode: r.unlock_mode,
    adsRequired: Number(r.ads_required) || 1,
    feeMinor: Number(r.fee_minor) || 0,
    currency: r.currency || 'NGN',
    status: r.status,
    sortOrder: Number(r.sort_order) || 0,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

/** What the unlock options look like for one user. Pure. */
export function unlockOptions(v, { unlockSource = null, adsWatched = 0 } = {}) {
  const unlocked = !!unlockSource;
  const need = v.adsRequired;
  const watched = Math.min(Math.max(0, Number(adsWatched) || 0), need);
  return {
    ad: { available: !unlocked && modeHasAd(v.unlockMode), adsRequired: need, adsWatched: watched, purpose: `${TRAINING_PURPOSE}${v.id}` },
    fee: {
      available: !unlocked && modeHasFee(v.unlockMode),
      feeMinor: v.feeMinor,
      currency: v.currency,
      displayFee: v.feeMinor > 0 ? formatPrice(v.feeMinor, v.currency) : null,
    },
  };
}

/** The app's card and list view. Never includes a URL to the video or the materials. */
export function videoCard(v, { unlockSource = null, adsWatched = 0 } = {}) {
  const unlocked = !!unlockSource;
  return {
    id: v.id,
    title: v.title,
    description: v.description,
    category: v.category,
    thumbnailUrl: v.thumbnailUrl,
    durationSec: v.durationSec,
    unlockMode: v.unlockMode,
    adsRequired: v.adsRequired,
    adsWatched: Math.min(Math.max(0, Number(adsWatched) || 0), v.adsRequired),
    fee: v.feeMinor / 100,
    feeMinor: v.feeMinor,
    currency: v.currency,
    displayFee: v.feeMinor > 0 ? formatPrice(v.feeMinor, v.currency) : null,
    unlocked,
    unlockSource: unlockSource || null,
    hasMaterials: !!v.materialsUrl,
    sortOrder: v.sortOrder,
  };
}

/** The detail view. videoUrl and materialsUrl appear ONLY when the user has an unlock row. */
export function videoDetail(v, { unlockSource = null, adsWatched = 0 } = {}) {
  const card = videoCard(v, { unlockSource, adsWatched });
  const out = { ...card, options: unlockOptions(v, { unlockSource, adsWatched }) };
  if (unlockSource) {
    out.videoUrl = v.videoUrl;
    out.materialsUrl = v.materialsUrl || null;
  }
  return out;
}

// ---------- guards ----------

/** Refuses a fee checkout that makes no sense. Throws ApiError. Pure. */
export function assertFeeCheckout(v, unlockSource) {
  if (unlockSource) throw new ApiError(409, 'ALREADY_UNLOCKED', 'You have already unlocked this video');
  if (!modeHasFee(v.unlockMode) || v.feeMinor <= 0) throw new ApiError(409, 'NOT_FEE_UNLOCK', 'This video is unlocked by watching ads');
}

// ---------- database ----------

const VIDEO_COLS = `v.id, v.title, v.description, v.category, v.thumbnail_url, v.video_url, v.duration_sec, v.materials_url,
  v.unlock_mode, v.ads_required, v.fee_minor, v.currency, v.status, v.sort_order, v.created_at, v.updated_at`;

/** One published video (the app's view). Hidden and draft videos are "not found" to everyone but the admin API. */
export async function publishedVideo(env, id) {
  if (!UUID_RE.test(String(id || ''))) throw notFound('Training video not found');
  const r = await one(env, `SELECT ${VIDEO_COLS} FROM training_videos v WHERE v.id = $1 AND v.status = 'published'`, [id]);
  if (!r) throw notFound('Training video not found');
  return rowToVideo(r);
}

/** The user's unlock source for one video, or null. */
export async function unlockSourceOf(env, userId, videoId) {
  const r = await one(env, 'SELECT source FROM training_unlocks WHERE user_id = $1 AND video_id = $2', [userId, videoId]);
  return r ? r.source : null;
}

async function adsWatchedOf(env, userId, videoId) {
  const r = await one(env, 'SELECT ads FROM training_ad_progress WHERE user_id = $1 AND video_id = $2', [userId, videoId]);
  return r ? Number(r.ads) || 0 : 0;
}

/** GET /training/videos: published videos with the user's unlock state (no URLs). */
export async function libraryFor(env, userId) {
  const rows = await q(env, `SELECT ${VIDEO_COLS}, u.source AS unlock_source, COALESCE(p.ads, 0)::int AS ads_watched
    FROM training_videos v
      LEFT JOIN training_unlocks u ON u.video_id = v.id AND u.user_id = $1
      LEFT JOIN training_ad_progress p ON p.video_id = v.id AND p.user_id = $1
    WHERE v.status = 'published'
    ORDER BY v.sort_order, v.created_at DESC
    LIMIT 300`, [userId]);
  return rows.map((r) => {
    const v = rowToVideo(r);
    // a free video is open to everyone: its unlock row is written when the detail is opened
    const source = r.unlock_source || (v.unlockMode === 'free' ? 'free' : null);
    return videoCard(v, { unlockSource: source, adsWatched: r.ads_watched });
  });
}

/**
 * GET /training/videos/:id. For a free video this writes the unlock row first, so the URL rule holds: a URL is returned
 * only when a row exists.
 */
export async function detailFor(env, userId, id) {
  const v = await publishedVideo(env, id);
  if (v.unlockMode === 'free') {
    await q(env, `INSERT INTO training_unlocks (user_id, video_id, source) VALUES ($1, $2, 'free') ON CONFLICT (user_id, video_id) DO NOTHING`, [userId, v.id]);
  }
  const source = await unlockSourceOf(env, userId, v.id);
  const adsWatched = await adsWatchedOf(env, userId, v.id);
  return videoDetail(v, { unlockSource: source, adsWatched });
}

/**
 * One verified rewarded ad toward a video (SSV purpose 'training:<videoId>', or the dev claim). Each transaction id
 * counts once. When the count reaches adsRequired, the unlock row is written.
 * → { credited, duplicate?, ignored?, trainingUnlocked, adsWatched, adsRequired }
 */
export async function applyTrainingAd(env, userId, videoId, { transactionId = null, verified = false } = {}) {
  if (!UUID_RE.test(String(videoId || ''))) return { credited: false, ignored: true };
  const r = await one(env, `SELECT ${VIDEO_COLS} FROM training_videos v WHERE v.id = $1 AND v.status = 'published'`, [videoId]);
  if (!r) return { credited: false, ignored: true };
  const v = rowToVideo(r);
  if (!modeHasAd(v.unlockMode)) return { credited: false, ignored: true };
  if (await unlockSourceOf(env, userId, v.id)) {
    return { credited: false, trainingUnlocked: true, adsWatched: v.adsRequired, adsRequired: v.adsRequired };
  }
  const txId = transactionId || `dev-${crypto.randomUUID()}`;
  const ins = await one(env, `INSERT INTO training_ad_credits (transaction_id, user_id, video_id, verified) VALUES ($1, $2, $3, $4)
    ON CONFLICT (transaction_id) DO NOTHING RETURNING transaction_id`, [txId, userId, v.id, !!verified]);
  if (!ins) return { credited: false, duplicate: true, adsWatched: await adsWatchedOf(env, userId, v.id), adsRequired: v.adsRequired };
  const prog = await one(env, `INSERT INTO training_ad_progress (user_id, video_id, ads) VALUES ($1, $2, 1)
    ON CONFLICT (user_id, video_id) DO UPDATE SET ads = LEAST(training_ad_progress.ads + 1, $3), updated_at = now()
    RETURNING ads`, [userId, v.id, v.adsRequired]);
  const done = prog.ads >= v.adsRequired;
  if (done) {
    await q(env, `INSERT INTO training_unlocks (user_id, video_id, source, ref) VALUES ($1, $2, 'ad', $3) ON CONFLICT (user_id, video_id) DO NOTHING`, [userId, v.id, txId]);
  }
  return { credited: true, trainingUnlocked: done, adsWatched: Math.min(prog.ads, v.adsRequired), adsRequired: v.adsRequired };
}

/** Paystack fee paid (called from settlePayment for kind 'training'). Idempotent: a repeat settle changes nothing. */
export async function grantTrainingUnlock(env, { userId, videoId, ref }) {
  if (!UUID_RE.test(String(videoId || ''))) throw notFound('Training video not found');
  await q(env, `INSERT INTO training_unlocks (user_id, video_id, source, ref) VALUES ($1, $2, 'fee', $3)
    ON CONFLICT (user_id, video_id) DO NOTHING`, [userId, videoId, ref]);
  return { granted: true, source: 'fee' };
}

// ---------- admin ----------

export async function adminVideos(env) {
  const rows = await q(env, `SELECT ${VIDEO_COLS},
      (SELECT count(*)::int FROM training_unlocks u WHERE u.video_id = v.id AND u.source = 'ad') AS unlocks_ad,
      (SELECT count(*)::int FROM training_unlocks u WHERE u.video_id = v.id AND u.source = 'fee') AS unlocks_fee,
      (SELECT count(*)::int FROM training_unlocks u WHERE u.video_id = v.id AND u.source = 'free') AS unlocks_free,
      (SELECT count(*)::int FROM paystack_payments p WHERE p.kind = 'training' AND p.target_id = v.id::text AND p.status = 'success') AS paid_count
    FROM training_videos v ORDER BY v.sort_order, v.created_at DESC LIMIT 500`);
  return rows.map((r) => ({
    ...adminShape(rowToVideo(r)),
    unlocks: { total: r.unlocks_ad + r.unlocks_fee + r.unlocks_free, ad: r.unlocks_ad, fee: r.unlocks_fee, free: r.unlocks_free },
    paidCount: r.paid_count,
  }));
}

export function adminShape(v) {
  return {
    id: v.id, title: v.title, description: v.description, category: v.category, thumbnailUrl: v.thumbnailUrl,
    videoUrl: v.videoUrl, durationSec: v.durationSec, materialsUrl: v.materialsUrl, unlockMode: v.unlockMode,
    adsRequired: v.adsRequired, fee: v.feeMinor / 100, feeMinor: v.feeMinor, currency: v.currency, status: v.status,
    sortOrder: v.sortOrder, createdAt: v.createdAt, updatedAt: v.updatedAt,
  };
}

export async function adminCreateVideo(env, input) {
  const v = cleanVideo(input, null);
  const r = await one(env, `INSERT INTO training_videos (title, description, category, thumbnail_url, video_url, duration_sec, materials_url,
      unlock_mode, ads_required, fee_minor, currency, status, sort_order)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
  [v.title, v.description, v.category, v.thumbnailUrl, v.videoUrl, v.durationSec, v.materialsUrl, v.unlockMode, v.adsRequired, v.feeMinor, v.currency, v.status, v.sortOrder]);
  return r.id;
}

/** Edits a video. A fee or mode change applies to new unlocks only; people who already unlocked keep the video. */
export async function adminUpdateVideo(env, id, input) {
  if (!UUID_RE.test(String(id || ''))) throw notFound('Training video not found');
  const cur = rowToVideo(await one(env, `SELECT ${VIDEO_COLS} FROM training_videos v WHERE v.id = $1`, [id]));
  if (!cur) throw notFound('Training video not found');
  const v = cleanVideo(input, cur);
  await q(env, `UPDATE training_videos SET title = $2, description = $3, category = $4, thumbnail_url = $5, video_url = $6, duration_sec = $7,
      materials_url = $8, unlock_mode = $9, ads_required = $10, fee_minor = $11, currency = $12, status = $13, sort_order = $14, updated_at = now()
    WHERE id = $1`,
  [id, v.title, v.description, v.category, v.thumbnailUrl, v.videoUrl, v.durationSec, v.materialsUrl, v.unlockMode, v.adsRequired, v.feeMinor, v.currency, v.status, v.sortOrder]);
  return cur;
}
