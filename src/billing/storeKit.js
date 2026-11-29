// BIBLENESTRA PLUS IN THE STORES — web (and any platform without a store). Same exports as storeKit.native.js, and every
// call answers "unavailable", so the Plans screen shows "Subscribe in the BibleNestra app on Android or iPhone".
export const STORE_UNAVAILABLE = 'STORE_UNAVAILABLE';
const unavailable = () => Object.assign(new Error('Subscriptions are bought in the BibleNestra app on Android or iPhone'), { code: STORE_UNAVAILABLE });

export const storeLinked = () => false;
export async function loadPlusProducts() { return {}; }
export async function purchaseSubscription() { throw unavailable(); }
export function receiptOf() { return null; }
export async function finishPurchase() { return true; }
export async function availablePurchases() { return []; }
export async function openManageSubscriptions() { throw unavailable(); }
