// TRAINING VIDEOS (client round 5, items 2 and 14). Signed in:
//   GET  /training/videos                  → { items: [card …] }. Cards never include a video or materials URL.
//   GET  /training/videos/:id              → the detail. videoUrl and materialsUrl appear ONLY once the user has an unlock
//                                            row. options.ad / options.fee say how it can be unlocked (fee.method = the
//                                            Paystack row for the checkout sheet).
//   POST /training/videos/:id/unlock-ad    dev builds only (ADS_CLIENT_CLAIM=true): counts one ad at once. Production
//                                            credits the ad through AdMob SSV with purpose 'training:<id>' (routes/rewards.js).
//   POST /training/videos/:id/unlock-fee   → { checkout: { reference, url }, payment }. Pay on Paystack, then poll
//                                            GET /payments/paystack/:reference (routes/paystack.js) as for every purchase.
// Admin (/admin/api/training/*, admin only): list with unlock counts, create, edit (status draft | published | hidden).
// The "Training videos" admin tab is registered from lib/trainingAdminPage.js.
import { Hono } from 'hono';
import { ApiError, uuidParam } from '../lib/http.js';
import { rateLimit } from '../lib/wallet.js';
import { audit, requireAdmin, registerAdminScript } from './admin.js';
import { paystackMethod, inAppEnabled, startTrainingCheckout } from '../lib/paystackCheckout.js';
import { applyAdReward } from './rewards.js';
import {
  TRAINING_PURPOSE, publishedVideo, unlockSourceOf, libraryFor, detailFor, adminVideos, adminCreateVideo, adminUpdateVideo,
} from '../lib/training.js';
import { TRAINING_ADMIN_SCRIPT } from '../lib/trainingAdminPage.js';

registerAdminScript(TRAINING_ADMIN_SCRIPT);

const origin = (c) => new URL(c.req.url).origin;
const optionalBody = async (c) => { try { return (await c.req.json()) || {}; } catch (e) { return {}; } };

export const trainingApp = new Hono();

trainingApp.get('/training/videos', async (c) => c.json({ items: await libraryFor(c.env, c.get('user').id) }));

trainingApp.get('/training/videos/:id', async (c) => {
  const me = c.get('user');
  const out = await detailFor(c.env, me.id, uuidParam(c));
  if (out.options.fee.available) {
    out.options.fee.method = paystackMethod(c.env, { inApp: await inAppEnabled(c.env), currency: out.currency });
  }
  return c.json(out);
});

trainingApp.post('/training/videos/:id/unlock-ad', async (c) => {
  if (c.env.ADS_CLIENT_CLAIM !== 'true') throw new ApiError(403, 'SSV_REQUIRED', 'Rewards are verified by the ad network');
  const me = c.get('user');
  const v = await publishedVideo(c.env, uuidParam(c));
  if (v.unlockMode !== 'ad' && v.unlockMode !== 'ad_or_fee') throw new ApiError(409, 'NO_AD_ROUTE', 'This video is unlocked with a fee');
  await applyAdReward(c.env, me.id, `${TRAINING_PURPOSE}${v.id}`);
  return c.json(await detailFor(c.env, me.id, v.id));
});

trainingApp.post('/training/videos/:id/unlock-fee', async (c) => {
  const me = c.get('user');
  await rateLimit(c.env, `training_checkout:${me.id}`, 10, 60);
  const v = await publishedVideo(c.env, uuidParam(c));
  const source = await unlockSourceOf(c.env, me.id, v.id);
  const b = await optionalBody(c);
  const r = await startTrainingCheckout(c.env, me, { video: v, unlockSource: source, email: b.email, origin: origin(c) });
  return c.json(r, 201);
});

// ---------- admin ----------
export const adminTraining = new Hono();
adminTraining.use('/admin/api/training', requireAdmin);
adminTraining.use('/admin/api/training/*', requireAdmin);

adminTraining.get('/admin/api/training/videos', async (c) => c.json({ items: await adminVideos(c.env) }));

adminTraining.post('/admin/api/training/videos', async (c) => {
  const me = c.get('user');
  const b = await optionalBody(c);
  const id = await adminCreateVideo(c.env, b);
  const row = await adminVideos(c.env);
  const item = row.find((x) => x.id === id);
  await audit(c.env, me, 'training.video.create', 'training_video', id, { title: item ? item.title : null, status: item ? item.status : null });
  return c.json({ item }, 201);
});

adminTraining.put('/admin/api/training/videos/:id', async (c) => {
  const me = c.get('user');
  const id = uuidParam(c);
  const b = await optionalBody(c);
  const before = await adminUpdateVideo(c.env, id, b);
  const row = await adminVideos(c.env);
  const item = row.find((x) => x.id === id);
  await audit(c.env, me, 'training.video.update', 'training_video', id, { title: item.title, status: item.status, was: before.status });
  return c.json({ item });
});
