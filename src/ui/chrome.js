// Tiny shared flag so a screen can tell App.js whether the surrounding chrome
// (page background, status bar, tab bar) should be dark — used by Socials:
// the Facebook-style feed is light, the full-screen Videos reels are dark.
import { useEffect, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

let socialsDark = false;
const subs = new Set();

export function setSocialsDark(v) {
  if (socialsDark === !!v) return;
  socialsDark = !!v;
  subs.forEach((fn) => fn(socialsDark));
}

export function useSocialsDark() {
  const [v, setV] = useState(socialsDark);
  useEffect(() => { subs.add(setV); setV(socialsDark); return () => subs.delete(setV); }, []);
  return v;
}

// Immersive mode: the Socials Videos section fills the screen, so App.js hides the tab bar and mini-player.
let socialsImmersive = false;
const immSubs = new Set();
export function setSocialsImmersive(v) {
  if (socialsImmersive === !!v) return;
  socialsImmersive = !!v;
  immSubs.forEach((fn) => fn(socialsImmersive));
}
export function useSocialsImmersive() {
  const [v, setV] = useState(socialsImmersive);
  useEffect(() => { immSubs.add(setV); setV(socialsImmersive); return () => immSubs.delete(setV); }, []);
  return v;
}

// Bible full-screen reading: while true (Bible tab open, reader idle) App.js slides the tab bar away;
// the reader's small arrow handle sets it back to false, and the reader hides it again after a few
// seconds or as soon as the text scrolls.
let bibleImmersive = false;
const bibleSubs = new Set();
export function setBibleImmersive(v) {
  if (bibleImmersive === !!v) return;
  bibleImmersive = !!v;
  bibleSubs.forEach((fn) => fn(bibleImmersive));
}
export function useBibleImmersive() {
  const [v, setV] = useState(bibleImmersive);
  useEffect(() => { bibleSubs.add(setV); setV(bibleImmersive); return () => bibleSubs.delete(setV); }, []);
  return v;
}

// ─── AUTO-HIDING NAVIGATION (X-style) ─────────────────────────────────────────────────────────────────────────────
// One shared Animated value drives the bottom dock (App.js) and the fixed top bars (Discover, Socials):
// 1 = shown, 0 = hidden. Scroll down past a small threshold → both slide away; scroll up → both come back at once;
// stop scrolling → both come back after ~400ms. Near the top of a page they always stay visible.
// Only Animated.timing on the native driver touches this value, and it is used in transforms only (never height,
// padding or bottom), so the content never resizes or jumps. No React state changes while scrolling.

const ND = Platform.OS !== 'web';
export const chromeShown = new Animated.Value(1);
const AUTO = { threshold: 12, topZone: 56, idleMs: 400, duration: 280 };
let shown = true;
let lastY = 0;
let acc = 0;
let idle = null;

function animateTo(v) {
  if ((v === 1) === shown) return;
  shown = v === 1;
  Animated.timing(chromeShown, { toValue: v, duration: AUTO.duration, easing: Easing.inOut(Easing.cubic), useNativeDriver: ND }).start();
}
export function showChrome() { if (idle) { clearTimeout(idle); idle = null; } acc = 0; animateTo(1); }
export function hideChrome() { animateTo(0); }
/** Back to visible at once (tab change, screen pushed, unmount) and forget the last scroll position. */
export function resetChrome() { showChrome(); lastY = 0; }

/** Feed every vertical scroll position of a tab's main list here (from an onScroll listener). */
export function onChromeScroll(y, contentH = 0, layoutH = 0) {
  const max = contentH > layoutH ? contentH - layoutH : Infinity;
  const cy = Math.max(0, Math.min(y, max)); // ignore iOS rubber-banding at either end
  const dy = cy - lastY;
  lastY = cy;
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { idle = null; showChrome(); }, AUTO.idleMs); // scrolling stopped → bring the bars back
  if (cy <= AUTO.topZone) { acc = 0; animateTo(1); return; }
  if (dy === 0) return;
  if ((dy > 0) !== (acc > 0)) acc = 0; // direction changed: start counting again
  acc += dy;
  if (acc > AUTO.threshold) hideChrome();
  else if (acc < -AUTO.threshold) showChrome();
}
/** A ready-made onScroll for a plain ScrollView / FlatList (use scrollEventThrottle={16}). */
export function chromeScrollHandler(e) {
  const n = e && e.nativeEvent;
  if (!n) return;
  onChromeScroll(n.contentOffset.y, n.contentSize && n.contentSize.height, n.layoutMeasurement && n.layoutMeasurement.height);
}

// The bottom dock's height (tab bar + mini player), measured in App.js, so tab screens can pad their scroll content.
let bottomInset = 0;
const insetSubs = new Set();
export function setBottomInset(h) {
  const v = Math.round(h || 0);
  if (Math.abs(v - bottomInset) < 1) return;
  bottomInset = v;
  insetSubs.forEach((fn) => fn(bottomInset));
}
export function useBottomInset() {
  const [v, setV] = useState(bottomInset);
  useEffect(() => { insetSubs.add(setV); setV(bottomInset); return () => insetSubs.delete(setV); }, []);
  return v;
}
