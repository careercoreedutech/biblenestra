// PARTNER CURRENCY (R5 item 11): the partner dashboards can show money in NGN, USD, GBP or EUR. Conversion is for display
// only. These tests cover the rate precedence (admin override → live table → seed), the admin save, the GET /portfolio/fx
// payload, and the display formatting that the app uses (src/portfolio/currencyMath.js, loaded directly). No network.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from '../dev/local-env.mjs';
import { q } from '../src/lib/db.js';
import { invalidateConfig } from '../src/lib/wallet.js'; // the test writes wallet_config directly, so the config cache is dropped
import { effectiveRates, checkFxOverrides, fxOverridesFromBody, fxPayload, DISPLAY_CURRENCIES } from '../src/lib/portfolioFx.js';
import { FX_SEED } from '../src/lib/fundmeMoney.js';
import { convertMinor, moneyLine, totalLine, formatAmount, rateNote, rateFor } from '../../src/portfolio/currencyMath.js';

let env; const app = createApp();
before(async () => {
  env = { __db: await makeDb(null), MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', PUBLIC_API_URL: 'https://api.test' };
  const boss = (await call('boss', 'GET', '/me')).json;
  await q(env, `UPDATE users SET role = 'admin' WHERE id = $1`, [boss.id]);
  await call('alice', 'GET', '/me');
});

async function call(user, method, path, body) {
  const h = {};
  if (user) h['X-Dev-User'] = user;
  let b;
  if (body !== undefined) { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await app.fetch(new Request(`http://api.test${path}`, { method, headers: h, body: b }), env);
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch (e) { json = text; }
  return { status: res.status, json };
}

const LIVE = { NGN: 1, USD: 1450, GBP: 1900, EUR: 1600 };

test('effectiveRates: an admin override wins, then the live table, then the seed; NGN is always 1', () => {
  const r = effectiveRates({ overrides: { USD: 1600, updatedAt: '2026-11-28T09:00:00.000Z' }, live: LIVE, liveSource: 'exchangerate-api', liveUpdatedAt: '2026-11-28T06:00:00.000Z' });
  assert.deepEqual(r.NGN, { ngnPerUnit: 1, source: 'base', updatedAt: null });
  assert.deepEqual(r.USD, { ngnPerUnit: 1600, source: 'admin', updatedAt: '2026-11-28T09:00:00.000Z' });
  assert.deepEqual(r.GBP, { ngnPerUnit: 1900, source: 'live', updatedAt: '2026-11-28T06:00:00.000Z' });
  assert.equal(r.EUR.source, 'live');
  const manual = effectiveRates({ overrides: {}, live: LIVE, liveSource: 'manual', liveUpdatedAt: null });
  assert.equal(manual.USD.source, 'table', 'a table typed by hand is labelled as the table, not as live');
  const seed = effectiveRates({ overrides: {}, live: { NGN: 1 }, liveSource: null });
  assert.equal(seed.USD.source, 'seed');
  assert.equal(seed.USD.ngnPerUnit, FX_SEED.USD);
});

test('checkFxOverrides accepts USD, GBP, EUR rates and an updatedAt time; refuses anything else', () => {
  assert.equal(checkFxOverrides({}), true);
  assert.equal(checkFxOverrides({ USD: 1550, GBP: null, updatedAt: '2026-11-28T00:00:00.000Z' }), true);
  assert.equal(checkFxOverrides({ USD: 0 }), false);
  assert.equal(checkFxOverrides({ USD: -3 }), false);
  assert.equal(checkFxOverrides({ USD: '1550' }), false);
  assert.equal(checkFxOverrides({ NGN: 1 }), false, 'NGN is the base, not an override');
  assert.equal(checkFxOverrides({ JPY: 9 }), false);
  assert.equal(checkFxOverrides({ USD: 1550, updatedAt: 'not a date' }), false);
  assert.equal(checkFxOverrides(null), false);
  assert.equal(checkFxOverrides([]), false);
});

test('fxOverridesFromBody keeps only valid rates and stamps the time of the save', () => {
  const at = new Date('2026-11-28T10:30:00Z');
  assert.deepEqual(fxOverridesFromBody({ USD: 1555, GBP: '', EUR: 'x' }, at), { USD: 1555, updatedAt: '2026-11-28T10:30:00.000Z' });
  assert.deepEqual(fxOverridesFromBody(null, at), { updatedAt: '2026-11-28T10:30:00.000Z' });
});

test('display currencies are the four the client asked for', () => {
  assert.deepEqual(DISPLAY_CURRENCIES, ['NGN', 'USD', 'GBP', 'EUR']);
});

test('GET /portfolio/fx: NGN base, the four currencies, and the rate in use for each', async () => {
  const r = await call('alice', 'GET', '/portfolio/fx');
  assert.equal(r.status, 200);
  assert.equal(r.json.base, 'NGN');
  assert.deepEqual(r.json.currencies, ['NGN', 'USD', 'GBP', 'EUR']);
  assert.equal(r.json.rates.NGN.ngnPerUnit, 1);
  assert.ok(r.json.rates.USD.ngnPerUnit > 0);
  assert.equal(r.json.attribution, null, 'no attribution while no rate comes from the live API');
});

test('GET /portfolio/fx needs a signed-in user', async () => {
  const r = await call(null, 'GET', '/portfolio/fx');
  assert.ok(r.status === 401 || r.status === 403, `got ${r.status}`);
});

test('admin saves a USD override: it is used, stamped with the time, and the rest of the table is unchanged', async () => {
  const before = (await call('alice', 'GET', '/portfolio/fx')).json;
  const put = await call('boss', 'PUT', '/admin/api/portfolio/config', { key: 'fx_rates', value: { USD: 1582.4 } });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  const after = (await call('alice', 'GET', '/portfolio/fx')).json;
  assert.equal(after.rates.USD.source, 'admin');
  assert.equal(after.rates.USD.ngnPerUnit, 1582.4);
  assert.ok(after.rates.USD.updatedAt, 'the save time is shown');
  assert.equal(after.rates.GBP.ngnPerUnit, before.rates.GBP.ngnPerUnit);
  const admin = await call('boss', 'GET', '/admin/api/portfolio/fx');
  assert.equal(admin.status, 200);
  assert.equal(admin.json.rates.USD.source, 'admin');
});

test('admin save refuses a bad rate, and a non-admin cannot save', async () => {
  const bad = await call('boss', 'PUT', '/admin/api/portfolio/config', { key: 'fx_rates', value: { USD: -1 } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'BAD_CONFIG');
  const notAdmin = await call('alice', 'PUT', '/admin/api/portfolio/config', { key: 'fx_rates', value: { USD: 1500 } });
  assert.ok(notAdmin.status === 401 || notAdmin.status === 403, `got ${notAdmin.status}`);
});

test('fxPayload reads the live table and its date from the server, not from the app', async () => {
  await q(env, `INSERT INTO fx_rate_status (id, source, rates_updated_at, updated_at) VALUES ('fundme', 'exchangerate-api', now(), now())
    ON CONFLICT (id) DO UPDATE SET source = 'exchangerate-api', rates_updated_at = now(), updated_at = now()`);
  await q(env, `DELETE FROM wallet_config WHERE key = 'fx_rates'`);
  invalidateConfig(env);
  const p = await fxPayload(env);
  assert.equal(p.rates.USD.source, 'live');
  assert.ok(p.asOf, 'the rate date is given');
  assert.ok(p.attribution && /Exchange Rate API/.test(p.attribution.label), 'attribution is required when the live API supplies a rate');
});

// ---- the display maths the app uses (src/portfolio/currencyMath.js) ----
const RATES = { NGN: { ngnPerUnit: 1 }, USD: { ngnPerUnit: 1500 }, GBP: { ngnPerUnit: 1950 }, EUR: { ngnPerUnit: 1700 } };

test('convertMinor converts from each row’s own currency, both ways, and keeps the stored amount intact', () => {
  assert.equal(convertMinor(1850000, 'NGN', 'USD', RATES), 1233); // ₦18,500 → $12.33
  assert.equal(convertMinor(1240, 'USD', 'NGN', RATES), 1860000); // $12.40 → ₦18,600
  assert.equal(convertMinor(1240, 'USD', 'USD', RATES), 1240);
  assert.equal(convertMinor(500, 'GBP', 'EUR', RATES), Math.round((500 * 1950) / 1700));
  assert.equal(convertMinor(500, 'XYZ', 'USD', RATES), null, 'no rate: null, the caller shows the stored amount');
  assert.equal(rateFor(RATES, 'EUR'), 1700);
});

test('moneyLine shows the converted figure first and the stored amount in brackets', () => {
  assert.equal(moneyLine(1240, 'USD', 'NGN', RATES), '≈ ₦18,600 ($12.40)');
  assert.equal(moneyLine(1850000, 'NGN', 'USD', RATES), '≈ $12.33 (₦18,500)');
  assert.equal(moneyLine(1850000, 'NGN', 'NGN', RATES), '₦18,500');
  assert.equal(moneyLine(1240, 'USD', 'GBP', { USD: { ngnPerUnit: 1500 } }), '$12.40', 'a missing target rate leaves the stored amount alone');
});

test('totalLine sums one currency in the display currency and several currencies after converting each', () => {
  const single = totalLine([{ currency: 'NGN', amountMinor: 1850000 }, { currency: 'NGN', amountMinor: 150000 }], 'amountMinor', 'USD', RATES);
  assert.equal(single.text, '≈ $13.33 (₦20,000)');
  assert.equal(single.mixed, false);
  const mixed = totalLine([{ currency: 'NGN', amountMinor: 1500000 }, { currency: 'USD', amountMinor: 1000 }], 'amountMinor', 'NGN', RATES);
  assert.equal(mixed.text, '₦30,000');
  assert.equal(mixed.mixed, true);
  const none = totalLine([], 'amountMinor', 'EUR', RATES);
  assert.equal(none.text, '€0');
});

test('formatAmount: two decimals only when there are cents; negatives keep their sign', () => {
  assert.equal(formatAmount(1240, 'USD'), '$12.40');
  assert.equal(formatAmount(1850000, 'NGN'), '₦18,500');
  assert.equal(formatAmount(-500, 'NGN'), '-₦5');
  assert.equal(formatAmount(999999, 'GBP'), '£9,999.99');
});

test('rateNote gives the rate date and the attribution, and nothing when there are no rates', () => {
  assert.equal(rateNote(null), '');
  const note = rateNote({ asOf: '2026-11-28T06:00:00.000Z', attribution: { label: 'Rates by Exchange Rate API' } });
  assert.match(note, /28 Nov 2026/);
  assert.match(note, /Rates by Exchange Rate API/);
  assert.equal(rateNote({ asOf: null, attribution: null }), 'Converted at the current rates');
});
