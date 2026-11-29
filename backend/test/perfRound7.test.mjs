// PERF (round 7): regression tests for the query budgets and caches. A query budget is the number of statements one
// request runs (each is a Neon HTTP round trip in production), so these fail if an N+1 loop or a repeated config read
// comes back.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from '../dev/local-env.mjs';
import { pageLimit } from '../src/lib/http.js';
import { getConfig, setConfig, invalidateConfig, CONFIG_TTL_MS } from '../src/lib/wallet.js';
import { expireDue } from '../src/lib/memberships.js';

const app = createApp();
function newEnv(db) {
  return { __db: db, MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', ADMIN_PASSWORD: 'pw-admin', REALTIME_SECRET: 'rt' };
}
// Counts every statement that goes through env.__db.query while `fn` runs.
function counting(env) {
  const state = { n: 0 };
  const orig = env.__db.query;
  env.__db.query = async (text, params) => { state.n += 1; return orig.call(env.__db, text, params); };
  state.stop = () => { env.__db.query = orig; };
  return state;
}
async function call(env, user, method, path, body) {
  const headers = { 'X-Dev-User': user };
  const init = { method, headers };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await app.fetch(new Request(`http://api.test${path}`, init), env);
  return { status: res.status, json: await res.json() };
}
async function budget(env, user, path) {
  const c = counting(env);
  try {
    const r = await call(env, user, 'GET', path);
    return { status: r.status, json: r.json, queries: c.n };
  } finally { c.stop(); }
}

let env;
before(async () => {
  env = newEnv(await makeDb(null));
  await call(env, 'pf_reader', 'GET', '/me');
  for (let i = 0; i < 6; i++) {
    await call(env, `pf_author${i}`, 'GET', '/me');
    await call(env, `pf_author${i}`, 'POST', '/posts', { text: `Prayer and grace from author ${i} about worship`, kind: 'Prayer' });
    await call(env, `pf_author${i}`, 'POST', '/posts', { text: `Bible study on the psalms, number ${i}` });
  }
  // the reader follows some of them, and reacts / comments so the affinity and activity signals have rows
  const me = (await call(env, 'pf_reader', 'GET', '/me')).json;
  const feedBefore = await call(env, 'pf_reader', 'GET', '/feed?limit=20');
  for (const p of feedBefore.json.items.slice(0, 4)) {
    await call(env, 'pf_reader', 'POST', `/posts/${p.id}/react`, { reaction: 'amen' });
    await call(env, 'pf_reader', 'POST', `/posts/${p.id}/comments`, { text: 'Amen, thank you' });
  }
  assert.ok(me.id);
});

test('pageLimit: missing, zero, negative, fractional and huge sizes give a safe page size', () => {
  assert.equal(pageLimit(undefined, { def: 20, max: 50 }), 20);
  assert.equal(pageLimit('', { def: 20, max: 50 }), 20);
  assert.equal(pageLimit('0', { def: 20, max: 50 }), 20);
  assert.equal(pageLimit('-5', { def: 20, max: 50 }), 20);
  assert.equal(pageLimit('abc', { def: 30, max: 50 }), 30);
  assert.equal(pageLimit('1.9', { def: 20, max: 50 }), 1);
  assert.equal(pageLimit('500', { def: 20, max: 50 }), 50);
  assert.equal(pageLimit('7', { def: 20, max: 50 }), 7);
});

test('config: a second read in the same isolate does not query wallet_config again', async () => {
  const e = newEnv(await makeDb(null));
  await getConfig(e); // warm
  const c = counting(e);
  try {
    await getConfig(e); await getConfig(e); await getConfig(e);
    assert.equal(c.n, 0);
  } finally { c.stop(); }
});

test('config: an admin change is seen at once, and a cached copy is never shared with the caller', async () => {
  const e = newEnv(await makeDb(null));
  assert.equal((await getConfig(e)).usd_ngn_rate, 1500);
  await setConfig(e, 'usd_ngn_rate', 1600);
  assert.equal((await getConfig(e)).usd_ngn_rate, 1600);
  // mutating what a caller got must not change the next read
  const first = await getConfig(e);
  first.gift_coin_rate.coins = 999;
  assert.equal((await getConfig(e)).gift_coin_rate.coins, 1);
});

test('config: separate databases never share a cache, and a direct write is visible after invalidateConfig', async () => {
  const a = newEnv(await makeDb(null));
  const b = newEnv(await makeDb(null));
  await setConfig(a, 'usd_ngn_rate', 1700);
  assert.equal((await getConfig(b)).usd_ngn_rate, 1500);
  await a.__db.query(`UPDATE wallet_config SET value = '1800'::jsonb WHERE key = 'usd_ngn_rate'`).catch(async () => {
    await a.__db.query(`INSERT INTO wallet_config (key, value) VALUES ('usd_ngn_rate', '1800'::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  });
  invalidateConfig(a);
  assert.equal((await getConfig(a)).usd_ngn_rate, 1800);
  assert.ok(CONFIG_TTL_MS >= 30000 && CONFIG_TTL_MS <= 60000, 'TTL is 30 to 60 seconds');
});

test('feed: the For you page runs a fixed number of statements, whatever the pool size', async () => {
  const r = await budget(env, 'pf_reader', '/feed?limit=20');
  assert.equal(r.status, 200);
  assert.ok(r.json.items.length > 0, 'the page has posts');
  assert.ok(r.queries <= 6, `For you used ${r.queries} statements`);
});

test('reels: the videos list uses the same bounded ranking', async () => {
  const r = await budget(env, 'pf_reader', '/videos?limit=10');
  assert.equal(r.status, 200);
  assert.ok(r.queries <= 6, `videos used ${r.queries} statements`);
});

test('membership manage list: the query count does not grow with the number of memberships', async () => {
  const e = newEnv(await makeDb(null));
  await call(e, 'pf_boss', 'GET', '/me');
  await e.__db.query("UPDATE users SET role = 'admin' WHERE clerk_id = 'dev_pf_boss'");
  const addMemberships = async (from, n) => {
    for (let i = from; i < from + n; i++) {
      const m = await e.__db.query(`INSERT INTO memberships (slug, title, status, published_at, member_count) VALUES ($1, $2, 'published', now(), $3) RETURNING id`,
        [`club-n${i}`, `Club ${i}`, i]);
      await e.__db.query(`INSERT INTO membership_plans (membership_id, name, price_minor, currency, interval, active) VALUES ($1, 'Monthly', 500000, 'NGN', 'month', true)`, [m[0].id]);
      await e.__db.query(`INSERT INTO membership_promos (membership_id, code, kind, value) VALUES ($1, $2, 'percent', 10)`, [m[0].id, `PROMO${i}`]);
    }
  };
  await addMemberships(1, 3);
  await call(e, 'pf_boss', 'GET', '/memberships/manage'); // warm the config cache, so both counts start from the same place
  const small = await budget(e, 'pf_boss', '/memberships/manage');
  assert.equal(small.status, 200);
  assert.equal(small.json.items.length, 3);
  await addMemberships(4, 12);
  const big = await budget(e, 'pf_boss', '/memberships/manage');
  assert.equal(big.json.items.length, 15);
  assert.equal(big.queries, small.queries, `3 memberships used ${small.queries} statements, 15 used ${big.queries}`);
  assert.ok(big.queries <= 14, `manage list used ${big.queries} statements`);
  // every row carries its own promo and plan (the batch groups by membership)
  const row = big.json.items.find((x) => x.slug === 'club-n7');
  assert.equal(row.promos.length, 1);
  assert.equal(row.promos[0].code, 'PROMO7');
  assert.equal(row.plans.length, 1);
});

test('expiry sweep: a limit caps the work of one run, and the next run takes the rest', async () => {
  const e = newEnv(await makeDb(null));
  const u = (await call(e, 'pf_sweep', 'GET', '/me')).json;
  const m = await e.__db.query(`INSERT INTO memberships (slug, title, status, published_at) VALUES ('club-sweep', 'Sweep', 'published', now()) RETURNING id`);
  for (let i = 0; i < 3; i++) {
    const other = await e.__db.query(`INSERT INTO users (clerk_id, display_name) VALUES ($1, $2) RETURNING id`, [`dev_sw${i}`, `Sw ${i}`]);
    await e.__db.query(`INSERT INTO membership_subscriptions (membership_id, user_id, status, source, expires_at)
      VALUES ($1, $2, 'active', 'test', now() - interval '1 day')`, [m[0].id, other[0].id]);
  }
  assert.equal(await expireDue(e, { limit: 2 }), 2);
  assert.equal(await expireDue(e, { limit: 2 }), 1);
  assert.equal(await expireDue(e, { limit: 2 }), 0);
  assert.ok(u.id);
});
