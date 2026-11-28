// PARTNER CURRENCY (R5 item 11): pure conversion and formatting for the Partner dashboards. No React imports, so the
// backend test suite can load it. Money is always passed in minor units (kobo, cents, pence). Conversion is for DISPLAY
// only: a stored amount is never changed, and each row is converted from its own currency.
//
// rates = the GET /portfolio/fx `rates` object: { NGN: { ngnPerUnit: 1 }, USD: { ngnPerUnit: 1500, source, updatedAt }, … }
// (ngnPerUnit = NGN per 1 unit of the currency, the same convention as the Fund Me table).

export const DISPLAY_CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'];
export const CURRENCY_SYMBOL = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };
export const CURRENCY_NAME = { NGN: 'Naira', USD: 'US dollars', GBP: 'Pounds', EUR: 'Euros' };
export const DEFAULT_DISPLAY = 'NGN';

/** NGN per 1 unit of `cur`, or null when no rate is known */
export function rateFor(rates, cur) {
  if (cur === 'NGN') return 1;
  const r = rates && rates[cur];
  const v = r && typeof r === 'object' ? r.ngnPerUnit : r;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/** minor units of `from` → minor units of `to`; null when a rate is missing. Both currencies have 2 decimals. */
export function convertMinor(minor, from, to, rates) {
  const n = Number(minor || 0);
  if (from === to) return Math.round(n);
  const a = rateFor(rates, from);
  const b = rateFor(rates, to);
  if (a == null || b == null) return null;
  return Math.round((n * a) / b);
}

/** "₦18,500" or "$12.40": two decimals only when there are cents */
export function formatAmount(minor, cur) {
  const n = Number(minor || 0) / 100;
  const cents = Math.round(Math.abs(n) * 100) % 100 !== 0;
  const body = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
  const sym = CURRENCY_SYMBOL[cur] || `${cur} `;
  return `${n < 0 ? '-' : ''}${sym}${body}`;
}

/**
 * One amount for display. In the display currency it is shown alone; in another currency it is converted and the
 * stored amount follows in brackets: "≈ $12.40 (₦18,500)". Without a rate the stored amount is shown as it is.
 */
export function moneyLine(minor, cur, display, rates) {
  const orig = formatAmount(minor, cur);
  if (!display || display === cur) return orig;
  const conv = convertMinor(minor, cur, display, rates);
  if (conv == null) return orig;
  return `≈ ${formatAmount(conv, display)} (${orig})`;
}

/**
 * A total over rows like { currency, amountMinor }. One currency: that total, converted as moneyLine does.
 * Several currencies: each row is converted to the display currency and added (rows with no rate are left out).
 * → { text, mixed, unpriced } where unpriced counts rows that could not be converted.
 */
export function totalLine(rows, key, display, rates) {
  const list = (rows || []).filter((r) => r && Number(r[key]) !== 0 && r[key] != null);
  const curs = [...new Set(list.map((r) => r.currency || 'NGN'))];
  if (curs.length === 0) return { text: moneyLine(0, display || DEFAULT_DISPLAY, display, rates), mixed: false, unpriced: 0 };
  if (curs.length === 1) {
    const sum = list.reduce((t, r) => t + Number(r[key]), 0);
    return { text: moneyLine(sum, curs[0], display, rates), mixed: false, unpriced: 0 };
  }
  let total = 0; let unpriced = 0;
  for (const r of list) {
    const c = convertMinor(r[key], r.currency || 'NGN', display, rates);
    if (c == null) unpriced += 1; else total += c;
  }
  return { text: formatAmount(total, display), mixed: true, unpriced };
}

/** "28 Nov 2026" from an ISO time, or '' */
export function rateDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The one line shown under converted figures: when the rates were taken, and who supplied them. The caller shows it only when something was converted. */
export function rateNote(fx) {
  if (!fx) return '';
  const date = rateDate(fx.asOf);
  const parts = [date ? `Converted at rates as of ${date}` : 'Converted at the current rates'];
  if (fx.attribution && fx.attribution.label) parts.push(fx.attribution.label);
  return parts.join(' · ');
}
