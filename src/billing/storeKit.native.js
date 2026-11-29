// BIBLENESTRA PLUS IN THE STORES (Android + iPhone). Library: react-native-iap 12.16.4 (its Expo config plugin is in app.json;
// it works on Expo SDK 52 with the old React Native architecture this app uses). Only this file imports the library;
// storeKit.js is the web stand-in. The library is loaded inside try/catch, so Expo Go and any build without the native
// module answer "unavailable" instead of crashing.
//
//   storeLinked()                      → true when the native store module is present
//   loadPlusProducts(productIds)       → { [productId]: { priceText, trialOfferToken, baseOfferToken, trialAvailable } }
//   purchaseSubscription({ productId, offerToken }) → the store's purchase (not finished yet)
//   receiptOf(purchase)                → { platform, purchaseToken } (Android) | { platform, signedTransaction } (iPhone)
//   finishPurchase(purchase)           → tells the store the purchase is delivered (after the server has verified it)
//   availablePurchases(productIds)     → the active Plus purchases on this store account (restore)
//   openManageSubscriptions(productId) → opens the Play / App Store subscription page
import { markExternalTrip } from '../ui/externalTrip'; // PLANS ON RETURN
import { Platform } from 'react-native';

let IAP = null;
try { IAP = require('react-native-iap'); } catch (e) { IAP = null; }

export const STORE_UNAVAILABLE = 'STORE_UNAVAILABLE';
const unavailable = () => Object.assign(new Error('The store is not available in this build'), { code: STORE_UNAVAILABLE });

export const storeLinked = () => !!(IAP && typeof IAP.requestSubscription === 'function');

let connecting = null;
async function connect() {
  if (!storeLinked()) throw unavailable();
  if (!connecting) {
    connecting = IAP.initConnection().catch((e) => { connecting = null; throw e; });
  }
  return connecting;
}

const micros = (v) => Number(v) || 0;
const lastPaidPhase = (phases) => [...(phases || [])].reverse().find((ph) => micros(ph.priceAmountMicros) > 0) || null;

/** Android: an offer whose first phase is free is the free-trial offer. The base offer is the plan without a trial. */
function androidProduct(s) {
  const offers = s.subscriptionOfferDetails || [];
  const phasesOf = (o) => (o.pricingPhases && o.pricingPhases.pricingPhaseList) || [];
  const trial = offers.find((o) => phasesOf(o).some((ph) => micros(ph.priceAmountMicros) === 0));
  const base = offers.find((o) => !phasesOf(o).some((ph) => micros(ph.priceAmountMicros) === 0)) || offers[0] || null;
  const price = lastPaidPhase(phasesOf(base || trial)) || lastPaidPhase(phasesOf(trial));
  return {
    priceText: price ? price.formattedPrice : '',
    trialOfferToken: trial ? trial.offerToken : null,
    baseOfferToken: base ? base.offerToken : null,
    trialAvailable: !!trial,
  };
}

/** iPhone: the store formats the price; a free-trial introductory offer is applied by the store when the member is eligible. */
function iosProduct(s) {
  return {
    priceText: s.localizedPrice || s.price || '',
    trialOfferToken: null,
    baseOfferToken: null,
    trialAvailable: s.introductoryPricePaymentModeIOS === 'FREETRIAL',
  };
}

export async function loadPlusProducts(productIds) {
  await connect();
  const list = (await IAP.getSubscriptions({ skus: productIds })) || [];
  const out = {};
  for (const s of list) {
    const productId = s.productId || s.id;
    if (!productId) continue;
    out[productId] = { productId, ...(Platform.OS === 'android' ? androidProduct(s) : iosProduct(s)) };
  }
  return out;
}

/** Opens the store's sheet. Resolves with the purchase; rejects with the store's error (E_USER_CANCELLED, E_ALREADY_OWNED…). */
export async function purchaseSubscription({ productId, offerToken }) {
  await connect();
  const request = Platform.OS === 'android'
    ? { sku: productId, subscriptionOffers: [{ sku: productId, offerToken }] }
    : { sku: productId, andDangerouslyFinishTransactionAutomaticallyIOS: false };
  markExternalTrip(10 * 60 * 1000); // PLANS ON RETURN: not after the store's purchase sheet
  const r = await IAP.requestSubscription(request);
  const purchase = Array.isArray(r) ? r[0] : r;
  if (!purchase) throw Object.assign(new Error('No purchase came back from the store'), { code: 'E_NO_PURCHASE' });
  return purchase;
}

export function receiptOf(purchase) {
  if (Platform.OS === 'android') return { platform: 'android', purchaseToken: purchase.purchaseToken || null };
  // StoreKit 2: the signed transaction (JWS) is verificationResultIOS; purchaseToken carries it on some builds
  const jws = purchase.verificationResultIOS || (String(purchase.purchaseToken || '').split('.').length === 3 ? purchase.purchaseToken : '');
  return { platform: 'ios', signedTransaction: jws || null };
}

export async function finishPurchase(purchase) {
  await connect();
  return IAP.finishTransaction({ purchase, isConsumable: false });
}

export async function availablePurchases(productIds) {
  await connect();
  const list = (await IAP.getAvailablePurchases({ alsoPublishToEventListener: false, automaticallyFinishRestoredTransactions: false, onlyIncludeActiveItems: true })) || [];
  return list.filter((p) => productIds.includes(p.productId));
}

export async function openManageSubscriptions(productId) {
  await connect();
  return IAP.deepLinkToSubscriptions({ sku: productId });
}
