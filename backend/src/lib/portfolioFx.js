// PARTNER CURRENCY (R5 item 11). Partner money is shown in NGN, USD, GBP or EUR, converted for DISPLAY ONLY.
// Stored amounts (portfolio_commissions, portfolio_withdrawals, paystack_payments) are never changed; each row is
// converted from its own currency.
//
// Rate for a currency = NGN per 1 unit (the same convention as the Fund Me table). The first that exists wins:
//   1. admin override: config `fx_rates` (Admin › Portfolio & Partners › Exchange rates), an NGN-base object
//      { USD?: number, GBP?: number, EUR?: number, updatedAt: ISO time of the last admin save }
//   2. the live table: config `fundme_fx_ngn_per_unit`, refreshed every 6 hours from open.er-api.com by lib/fxLive.js
//      (Fund Me owns that fetch; this file only reads it). Rate date = fx_rate_status.rates_updated_at
//   3. the seed (FX_SEED in lib/fundmeMoney.js), used only if neither has the currency
// Attribution: while any rate comes from the live API, "Rates by Exchange Rate API" must be shown (fxLive.js).
import { registerConfig, getConfig } from './wallet.js';
import { FX_SEED } from './fundmeMoney.js';
import { fxStatus, FX_SOURCE, FX_ATTRIBUTION } from './fxLive.js';

export const DISPLAY_CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'];
const OVERRIDABLE = ['USD', 'GBP', 'EUR'];
const validRate = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 1e7;
const iso = (d) => (d ? new Date(d).toISOString() : null);

/** The admin's override object: only USD, GBP and EUR, each a positive rate or absent (= use the live table) */
export function checkFxOverrides(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  for (const k of Object.keys(v)) {
    if (k === 'updatedAt') { if (v[k] !== null && (typeof v[k] !== 'string' || Number.isNaN(Date.parse(v[k])))) return false; continue; }
    if (!OVERRIDABLE.includes(k)) return false;
    if (v[k] !== null && !validRate(v[k])) return false;
  }
  return true;
}
registerConfig('fx_rates', {}, checkFxOverrides);

/** Pure: the effective rate for each currency from the three sources. NGN is always 1. */
export function effectiveRates({ overrides = {}, live = null, liveSource = null, liveUpdatedAt = null, seed = FX_SEED }) {
  const out = { NGN: { ngnPerUnit: 1, source: 'base', updatedAt: null } };
  for (const cur of OVERRIDABLE) {
    if (validRate(overrides[cur])) out[cur] = { ngnPerUnit: overrides[cur], source: 'admin', updatedAt: overrides.updatedAt || null };
    else if (live && validRate(live[cur])) out[cur] = { ngnPerUnit: live[cur], source: liveSource === FX_SOURCE ? 'live' : 'table', updatedAt: liveUpdatedAt };
    else out[cur] = { ngnPerUnit: seed[cur], source: 'seed', updatedAt: null };
  }
  return out;
}

/** The payload for GET /portfolio/fx: the rates the app converts with, their dates and the attribution line */
export async function fxPayload(env) {
  const cfg = await getConfig(env);
  const st = await fxStatus(env);
  const rates = effectiveRates({
    overrides: cfg.fx_rates && typeof cfg.fx_rates === 'object' ? cfg.fx_rates : {},
    live: cfg.fundme_fx_ngn_per_unit && typeof cfg.fundme_fx_ngn_per_unit === 'object' ? cfg.fundme_fx_ngn_per_unit : null,
    liveSource: st.source,
    liveUpdatedAt: st.ratesUpdatedAt,
  });
  const usesLive = Object.values(rates).some((r) => r.source === 'live');
  const dates = Object.values(rates).map((r) => r.updatedAt).filter(Boolean).sort();
  return {
    base: 'NGN',
    currencies: DISPLAY_CURRENCIES,
    rates,
    // the most recent date among the rates in use (shown once on the dashboards)
    asOf: dates.length ? dates[dates.length - 1] : null,
    attribution: usesLive ? { ...FX_ATTRIBUTION } : null,
    // for the admin: the override as stored, and the live table's own date
    overrides: cfg.fx_rates || {},
    liveUpdatedAt: iso(st.ratesUpdatedAt),
  };
}

/** Admin save: stamps the time of the change. Input: { USD?, GBP?, EUR? } (null or absent = use the live table). */
export function fxOverridesFromBody(v, now = new Date()) {
  const out = {};
  for (const cur of OVERRIDABLE) if (v && validRate(Number(v[cur]))) out[cur] = Number(v[cur]);
  out.updatedAt = now.toISOString();
  return out;
}
