// BibleNestra Plus. Sold ONLY through the stores (client decision 29 Nov): Google Play Billing on Android and Apple
// In-App Purchase on iPhone, with a 3-day free trial on every plan. Paystack is not used for Plus any more.
//
// Server: GET /plus?platform=android|ios (store plans, product ids, my plan), POST /plus/store/verify (a purchase is
// granted only after the store confirms it), POST /plus/cancel (old Paystack Plus only; store plans are cancelled in the
// store). Product ids and the trial length come from the server, so they can change without a release.
// Prices: the store's own localised price (loadPlusProducts). Until it arrives the card shows the plan without a price.
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as store from './storeKit';

export const NOT_IN_APP = 'Subscribe in the BibleNestra app on Android or iPhone';
export const TRIAL_LABEL = '3-day free trial';

// Offline fallback (before the server answers). Ids match the server's default plus_store_products.
export const PLUS_PLANS = [
  { id: 'weekly', label: 'Weekly', productId: 'bn_plus_weekly', interval: 'week', perText: 'a week', trialDays: 3 },
  { id: 'monthly', label: 'Monthly', productId: 'bn_plus_monthly', interval: 'month', perText: 'a month', trialDays: 3 },
  { id: 'yearly', label: 'Yearly', productId: 'bn_plus_yearly', interval: 'year', perText: 'a year', trialDays: 3 },
];

export class BillingNotReady extends Error {
  constructor(message = NOT_IN_APP) {
    super(message);
    this.code = 'BILLING_NOT_READY';
  }
}

const platformParam = () => (Platform.OS === 'android' || Platform.OS === 'ios' ? `?platform=${Platform.OS}` : '');
const storeSupported = () => Platform.OS === 'android' || Platform.OS === 'ios';
const isCancel = (e) => !!e && (e.code === 'E_USER_CANCELLED' || e.code === 'E_USER_CANCELED' || /cancel/i.test(String(e.message || '')));

/** GET /plus + the store's prices. → { data, error, reload, plans, storeLinked, storeSupported } */
export function usePlus(api) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [prices, setPrices] = useState({});
  const load = useCallback(async () => {
    if (!api || !api.online) return;
    try { setData(await api.request('GET', `/plus${platformParam()}`)); setError(null); } catch (e) { setError(e); }
  }, [api && api.online]);
  useEffect(() => { load(); }, [load]);

  const serverPlans = data && data.plans && data.plans.length ? data.plans : null;
  const planIds = (serverPlans || PLUS_PLANS).map((p) => p.productId || p.id);
  const idsKey = planIds.join(',');
  useEffect(() => {
    if (!store.storeLinked() || !storeSupported()) return undefined;
    let alive = true;
    store.loadPlusProducts((serverPlans || PLUS_PLANS).map((p) => p.productId)).then((p) => { if (alive) setPrices(p || {}); }).catch(() => {});
    return () => { alive = false; };
  }, [idsKey, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const plans = (serverPlans || PLUS_PLANS).map((p) => {
    const pr = prices[p.productId];
    return { ...p, priceText: pr && pr.priceText ? pr.priceText : '', trialLabel: TRIAL_LABEL, note: pr && pr.priceText ? `${TRIAL_LABEL}, then ${pr.priceText} ${p.perText || ''}`.trim() : TRIAL_LABEL };
  });
  return { data, error, reload: load, plans, prices, storeLinked: store.storeLinked(), storeSupported: storeSupported() };
}

/** Plus is available here when the store can sell it (server switched on and the store linked in this build). */
export function billingReady(plus) {
  return !!(plus && plus.store && plus.store.available && store.storeLinked());
}

/**
 * Buys a plan through the store, then the server verifies it and grants Plus. The purchase is finished in the store only
 * after the server has accepted it (so a failed grant is retried by restore, never lost).
 * → { status: 'success' | 'pending' | 'cancelled', premium, subscription }
 */
export async function buy(api, plan) {
  if (!api || !api.online) throw new BillingNotReady('Sign in to subscribe');
  if (!store.storeLinked() || !storeSupported()) throw new BillingNotReady(NOT_IN_APP);
  const products = await store.loadPlusProducts([plan.productId]);
  const product = products[plan.productId];
  if (!product) throw new BillingNotReady('This plan is not on sale in the store yet. Try again later.');
  let purchase;
  try {
    purchase = await store.purchaseSubscription({ productId: plan.productId, offerToken: product.trialOfferToken || product.baseOfferToken });
  } catch (e) {
    if (isCancel(e)) return { status: 'cancelled' };
    throw e;
  }
  const res = await api.request('POST', '/plus/store/verify', { ...store.receiptOf(purchase), productId: plan.productId });
  await store.finishPurchase(purchase).catch(() => {});
  const active = !!(res.subscription && res.subscription.hasAccess);
  return { status: active ? 'success' : 'pending', premium: !!res.premium, subscription: res.subscription };
}

/**
 * Restore: asks the store for this account's active Plus purchases and has the server check each one again.
 * → { restored, premium }
 */
export async function restore(api, productIds = PLUS_PLANS.map((p) => p.productId)) {
  if (!api || !api.online) throw new BillingNotReady('Sign in to restore');
  if (!store.storeLinked() || !storeSupported()) throw new BillingNotReady(NOT_IN_APP);
  const purchases = await store.availablePurchases(productIds);
  let premium = false;
  for (const p of purchases) {
    const res = await api.request('POST', '/plus/store/verify', { ...store.receiptOf(p), productId: p.productId });
    premium = premium || !!res.premium;
    await store.finishPurchase(p).catch(() => {});
  }
  if (!purchases.length) {
    const d = await api.request('GET', `/plus${platformParam()}`);
    premium = !!d.premium;
  }
  return { restored: premium, premium };
}

/** Store plans are cancelled in the Play / App Store subscription page (the stores handle cancelling). */
export async function manageInStore(plus) {
  const productId = plus && plus.subscription && plus.subscription.productId;
  if (!productId) throw new BillingNotReady('Nothing to manage in the store');
  return store.openManageSubscriptions(productId);
}

/** Paystack Plus only (subscribers from before the store change): renewal off, access until the period ends. */
export const cancelPlus = (api) => api.request('POST', '/plus/cancel');
