// Plans page at launch: decides once per cold start whether the BibleNestra Plus page opens before the app.
// Shown to signed-in users without an active Plus subscription. Admin switch and frequency come from GET /ads/config →
// extras.plansPage (registerConfig 'ad_extras'): frequency 'launch' = every cold start, 'daily' = once per calendar day.
// A launch opened by a deep link or a notification skips the page for that launch. Never shown to Plus members.
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getExtras, waitAdsConfig } from './remote';

const DAY_KEY = 'bn.plans.gate.day.v1';
let shownThisLaunch = false; // module state: a cold start (a fresh JS bundle) shows the page at most once

const safeAsync = async (fn) => { try { return await fn(); } catch (e) { return null; } };
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

/** Call when the Plans page has been dismissed after it was shown (keeps the 'daily' frequency honest). */
export function markPlansShown() {
  shownThisLaunch = true;
  safeAsync(() => AsyncStorage.setItem(DAY_KEY, localDay()));
}

/** null while deciding, then true (show the page now) or false (skip it for this launch). */
export function usePlansLaunchGate({ ready, onboarded, signedIn, premium }) {
  const [decision, setDecision] = useState(null);
  useEffect(() => {
    if (decision !== null || !ready) return undefined;
    // ROUND 5: a brand-new user sees the page right after registering, so wait (undecided) until onboarding is
    // finished and the account is signed in, instead of skipping this launch.
    if (!onboarded || !signedIn) return undefined;
    if (premium || shownThisLaunch) { setDecision(false); return undefined; }
    let alive = true;
    (async () => {
      await waitAdsConfig(1500); // the admin's switch and frequency must be known before deciding (cache or network)
      if (!alive) return;
      const cfg = getExtras().plansPage || {};
      if (cfg.enabled === false) { if (alive) setDecision(false); return; }
      // a deep link (biblenestra://…) or a notification that opened the app goes straight to its screen
      // (only the app's own biblenestra:// links count; on the web the page URL is not a deep link)
      const url = Platform.OS === 'web' ? null : await safeAsync(() => Linking.getInitialURL());
      if (typeof url === 'string' && url.startsWith('biblenestra://')) { if (alive) setDecision(false); return; }
      const Notifications = await safeAsync(() => require('expo-notifications'));
      const tapped = Notifications ? await safeAsync(() => Notifications.getLastNotificationResponseAsync()) : null;
      if (tapped) { if (alive) setDecision(false); return; }
      if (cfg.frequency === 'daily') {
        const last = await safeAsync(() => AsyncStorage.getItem(DAY_KEY));
        if (last === localDay()) { if (alive) setDecision(false); return; }
      }
      if (alive) setDecision(true);
    })();
    return () => { alive = false; };
  }, [ready, onboarded, signedIn, premium, decision]);
  return decision;
}

// ─── PLANS PAGE ON RETURN (client, 28 Nov: "when a person goes out and comes back, he should see the subscription page")
// When the app comes back to the foreground after at least extras.plansPage.resumeAfterSec seconds away (default 60),
// a signed-in member without Plus sees the Plans page again; "Continue free" plays one ad (App.js). Never on a return
// from a Paystack (or other) checkout: those flows call markExternalTrip() before leaving and endExternalTrip() after.
let externalUntil = 0;
/** A checkout or other flow is opening outside the app: the return must not show the Plans page. */
export function markExternalTrip(ms = 30 * 60 * 1000) { externalUntil = Date.now() + ms; }
/** The flow came back: returns count again (after a short grace, so the same return is still covered). */
export function endExternalTrip() { externalUntil = Date.now() + 3000; }

/** → [show, dismiss]. Watches the app going to the background and coming back. */
export function usePlansResumeGate({ ready, onboarded, signedIn, premium }) {
  const [show, setShow] = useState(false);
  const leftAt = useRef(0);
  const live = useRef({ ready, onboarded, signedIn, premium });
  live.current = { ready, onboarded, signedIn, premium };
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background' || next === 'inactive') {
        if (!leftAt.current) leftAt.current = Date.now();
        return;
      }
      if (next !== 'active') return;
      const away = leftAt.current ? Date.now() - leftAt.current : 0;
      leftAt.current = 0;
      const s = live.current;
      if (!s.ready || !s.onboarded || !s.signedIn || s.premium) return;
      if (Date.now() < externalUntil) return; // back from a checkout or another flow that left the app on purpose
      const cfg = getExtras().plansPage || {};
      if (cfg.enabled === false || cfg.onResume === false) return;
      const minAway = (Number.isFinite(cfg.resumeAfterSec) ? cfg.resumeAfterSec : 60) * 1000;
      if (away >= minAway) setShow(true);
    });
    return () => { if (sub && typeof sub.remove === 'function') sub.remove(); };
  }, []);
  return [show && !premium, () => setShow(false)];
}
