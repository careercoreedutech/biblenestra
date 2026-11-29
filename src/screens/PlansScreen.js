import { isDarkScheme } from '../design/palette';
// BibleNestra Plus, rebuilt in the Figma design (Plans in extendedScreens.tsx): the plus hero, the benefit list, the three
// plan cards and the store purchase. Plus is sold ONLY through Google Play (Android) and the App Store (iPhone), with a
// 3-day free trial on every plan (client decision 29 Nov). Prices and trial come from the store (src/billing).
// Shown once after onboarding as a gate (`gate` prop, with "Continue free"), and any time from
// Profile → Account → Plan (the "Plans" route). On the web, or where the store is unavailable, the screen says
// "Subscribe in the BibleNestra app on Android or iPhone".
import React, { useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../components/Icons';
import { FadeInUp, PressScale } from '../components/Motion';
import { useStore } from '../store';
import { useToast } from '../components/Toast';
import { usePlus, buy, restore, cancelPlus, manageInStore, NOT_IN_APP, TRIAL_LABEL } from '../billing';
import { paystackError } from '../billing/paystack';
import { useApi } from '../api/auth';
import { useSync } from '../api/sync';
import { useNav } from '../navigation';
import { useAds } from '../ads/Ads';
import { d, df, k, Grad, Tap, PageHeader } from '../design/sanctuary';

const BENEFITS = [
  { icon: 'quiz', title: 'No ads in your games', body: 'Play every round without video ads between questions.' },
  { icon: 'star', title: 'Supporter badge', body: 'A Plus badge on your profile.' },
  { icon: 'heart', title: 'Keep BibleNestra free', body: 'Scripture, prayer and community stay free for everyone.' },
  { icon: 'book', title: 'My Scripture Journey', body: 'Your reading goals and progress, kept together in one place.' },
  { icon: 'bell', title: 'Scripture pop-ups', body: 'Verses that come to you as you use the app.' },
  { icon: 'users', title: 'My Companion fellowship', body: 'Fellowship and reflection with your Scripture Companion.' },
];

const STORE_ERRORS = {
  STORE_NOT_CONFIGURED: 'BibleNestra Plus subscriptions open soon.',
  PURCHASE_NOT_VERIFIED: 'The store hasn’t confirmed this purchase yet. It will show here shortly, or tap Restore purchases.',
  PURCHASE_LINKED_ELSEWHERE: 'This store purchase already belongs to another BibleNestra account.',
  BAD_PRODUCT: 'This plan isn’t available right now.',
  E_ALREADY_OWNED: 'You already have this plan on this store account. Tap Restore purchases.',
};

function PlanCard({ plan, selected, onPress, flex }) {
  const price = plan.priceText || 'See price';
  return (
    <PressScale
      onPress={onPress}
      scaleTo={0.98}
      style={[styles.plan, selected && styles.planOn, { flex }]}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${plan.label}, ${price} ${plan.perText}, ${TRIAL_LABEL}`}
    >
      <View style={styles.trialChip}><Text style={styles.trialChipText}>3-day free trial</Text></View>
      <Text style={styles.planLabel}>{plan.label}</Text>
      <Text style={styles.planPrice} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{price}</Text>
      <Text style={styles.planPer}>{plan.perText}</Text>
      <Text style={styles.planNote}>after the trial</Text>
    </PressScale>
  );
}

function PlansContent({ gate, onDone }) {
  const { state } = useStore();
  const toast = useToast();
  const api = useApi();
  const sync = useSync();
  const plus = usePlus(api);
  const PLANS = plus.plans;
  const [choice, setChoice] = useState('yearly');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const plan = PLANS.find((p) => p.id === choice) || PLANS[0];
  const sub = plus.data && plus.data.subscription;
  const storeInfo = plus.data && plus.data.store;
  const serverReady = storeInfo ? !!storeInfo.available : null; // null while the server answers
  const inApp = plus.storeSupported && plus.storeLinked; // this build can buy through the store

  const subscribe = async () => {
    if (!inApp) { setNotice(NOT_IN_APP); return; }
    if (serverReady === false) { setNotice('BibleNestra Plus subscriptions open soon.'); return; }
    setBusy(true); setNotice(null);
    try {
      const r = await buy(api, plan);
      if (r.status === 'cancelled') return;
      if (r.status !== 'success') { setNotice(STORE_ERRORS.PURCHASE_NOT_VERIFIED); return; }
      if (sync.refresh) await sync.refresh().catch(() => {});
      plus.reload();
      toast.show('Welcome to BibleNestra Plus! Your free trial has started.', { icon: 'sparkles', haptic: 'success' });
      if (onDone) onDone('subscribed');
    } catch (e) {
      if (e && e.code === 'BILLING_NOT_READY') { setNotice(e.message); return; }
      setNotice((e && STORE_ERRORS[e.code]) || (e && e.message) || 'The purchase didn’t go through. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const onRestore = async () => {
    setNotice(null);
    try {
      const r = await restore(api, PLANS.map((p) => p.productId));
      if (r.premium) {
        if (sync.refresh) await sync.refresh().catch(() => {});
        plus.reload();
        toast.show('Plus restored', { icon: 'check', haptic: 'success' });
      } else setNotice('No active Plus plan found on this store account.');
    } catch (e) {
      setNotice(e && e.code === 'BILLING_NOT_READY' ? e.message : 'Couldn’t check right now — try again.');
    }
  };

  // Store plans: the store cancels them (Play / App Store subscription page). Paystack Plus from before the store change
  // can still be cancelled here: renewal off, Plus stays until the period ends (ROUND 5 item 8: the ad never blocks it).
  const ads = useAds();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const onManage = async () => {
    try { await manageInStore(plus.data); } catch (e) { toast.show((e && e.message) || 'Couldn’t open the store', { tone: 'error' }); }
  };
  const onCancel = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      await cancelPlus(api);
      plus.reload();
      setConfirmCancel(false);
      toast.show('Subscription cancelled. You keep Plus until the end of this period.', { icon: 'check' });
      try { await ads.showInterstitial({ surface: 'other', placement: 'subscription_cancel', ignoreCaps: true, evenForPremium: true, loadTimeoutMs: 8000 }); } catch (e) { /* no ad: fine */ }
    } catch (e) {
      toast.show(paystackError(e, 'Couldn’t cancel'), { tone: 'error' });
    } finally {
      setCancelling(false);
    }
  };
  const dateText = (iso) => { try { return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } };

  if (state.premium) {
    const onStore = !!(storeInfo && storeInfo.subscription && storeInfo.subscription.hasAccess);
    const live = onStore ? storeInfo.subscription : sub;
    const until = live && (live.accessUntil || live.currentPeriodEnd);
    const renews = !!(live && live.renewsOn);
    return (
      <View style={styles.wrap}>
        <PlusHero label="BibleNestra Plus" title="Thank you for supporting BibleNestra" body="Your games are ad-free and your profile shows a Plus badge.">
          {live && live.hasAccess ? <Text style={styles.heroSub}>{renews ? `Renews on ${dateText(live.renewsOn)}.` : `Plus runs until ${dateText(until)}.`}</Text> : null}
        </PlusHero>
        <View style={styles.subCard}>
          <Text style={styles.subKicker}>YOUR SUBSCRIPTION</Text>
          <View style={styles.subRow}><Text style={styles.subLabel}>Plan</Text><Text style={styles.subValue}>{live && live.planId ? `BibleNestra Plus · ${PLANS.find((p) => p.id === live.planId)?.label || live.planId}` : 'BibleNestra Plus'}</Text></View>
          <View style={styles.subRow}><Text style={styles.subLabel}>Bought through</Text><Text style={styles.subValue}>{onStore ? (storeInfo.subscription.provider === 'apple' ? 'Apple App Store' : 'Google Play') : 'Paystack (older plan)'}</Text></View>
          <View style={styles.subRow}><Text style={styles.subLabel}>Status</Text><Text style={styles.subValue}>{live && live.inTrial ? 'Free trial' : renews ? 'Active · renews automatically' : live && live.hasAccess ? 'Active · does not renew' : 'Active'}</Text></View>
          {until ? <View style={styles.subRow}><Text style={styles.subLabel}>{renews ? 'Next payment' : 'Access until'}</Text><Text style={styles.subValue}>{dateText(renews ? live.renewsOn : until)}</Text></View> : null}
          {onStore ? (
            <>
              <Text style={styles.subNote}>Plus is managed in your {storeInfo.subscription.provider === 'apple' ? 'App Store' : 'Google Play'} account. Cancel there and you keep Plus until the period ends.</Text>
              <PressScale onPress={onManage} style={styles.outlineBtn} accessibilityRole="button" accessibilityLabel="Manage subscription in the store">
                <Text style={styles.outlineText}>Manage subscription</Text>
              </PressScale>
            </>
          ) : sub && sub.hasAccess && sub.status === 'active' ? (
            confirmCancel ? (
              <View style={styles.confirmBox}>
                <Text style={styles.confirmText}>Cancel your subscription? You keep Plus until {dateText(until)}, then ads return.</Text>
                <View style={styles.confirmRow}>
                  <PressScale onPress={() => setConfirmCancel(false)} style={[styles.outlineBtn, styles.confirmBtn]} accessibilityRole="button" accessibilityLabel="Keep Plus">
                    <Text style={styles.outlineText}>Keep Plus</Text>
                  </PressScale>
                  <PressScale onPress={onCancel} style={[styles.outlineBtn, styles.confirmBtn, styles.dangerBtn]} accessibilityRole="button" accessibilityLabel="Yes, cancel subscription">
                    <Text style={[styles.outlineText, { color: '#FFFFFF' }]}>{cancelling ? 'Cancelling…' : 'Yes, cancel'}</Text>
                  </PressScale>
                </View>
              </View>
            ) : (
              <PressScale onPress={() => setConfirmCancel(true)} style={styles.outlineBtn} accessibilityRole="button" accessibilityLabel="Cancel subscription">
                <Text style={styles.outlineText}>Cancel subscription</Text>
              </PressScale>
            )
          ) : (
            <Text style={styles.subNote}>Your Plus is active. Nothing needs doing until it ends.</Text>
          )}
        </View>
        {gate ? <PrimaryCta label="Continue" onPress={() => onDone && onDone('premium')} /> : null}
      </View>
    );
  }

  const ctaLabel = !inApp ? 'Get BibleNestra Plus in the app' : plan.priceText ? `Start free trial · then ${plan.priceText} ${plan.perText}` : 'Start 3-day free trial';

  return (
    <View style={styles.wrap}>
      <FadeInUp distance={10}>
        <PlusHero label="Plus supporter" title="Go ad-free and go deeper" body="Everything you've seen stays free. Plus removes the ads and helps keep it that way. Every plan starts with a 3-day free trial." />
      </FadeInUp>

      <View style={styles.benefits}>
        {BENEFITS.map((b, i) => (
          <FadeInUp key={b.title} index={i} delay={120} distance={8} duration={340}>
            <View style={styles.benefit}>
              <View style={styles.benefitIcon}><Icon name={b.icon} size={18} color={d.plum} strokeWidth={2} /></View>
              <View style={styles.benefitText}>
                <Text style={styles.benefitTitle}>{b.title}</Text>
                <Text style={styles.benefitBody}>{b.body}</Text>
              </View>
              <Icon name="check" size={16} color={d.sageDark} strokeWidth={2.4} />
            </View>
          </FadeInUp>
        ))}
      </View>

      <View style={styles.plans} accessibilityRole="radiogroup">
        {PLANS.map((p) => (
          <PlanCard key={p.id} plan={p} selected={p.id === choice} flex={1} onPress={() => { setChoice(p.id); setNotice(null); }} />
        ))}
      </View>

      {notice ? (
        <FadeInUp distance={6} duration={260}>
          <View style={styles.notice}>
            <Icon name="clock" size={16} color={d.goldDark} />
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        </FadeInUp>
      ) : null}

      {!inApp ? (
        <View style={styles.notice}>
          <Icon name="link" size={16} color={d.goldDark} />
          <Text style={styles.noticeText}>{NOT_IN_APP}.</Text>
        </View>
      ) : null}

      <PrimaryCta label={ctaLabel} onPress={subscribe} busy={busy} />

      <Text style={styles.fine}>
        Plus starts with a 3-day free trial. After the trial, your store charges the price shown for {plan.perText} and renews it until you cancel. Cancel any time in your Google Play or App Store subscription settings. Prices are in your local currency.
      </Text>
      <View style={styles.footRow}>
        <PressScale onPress={onRestore} style={styles.outlineBtn} accessibilityRole="button" accessibilityLabel="Restore purchases">
          <Text style={styles.outlineText}>Restore purchases</Text>
        </PressScale>
      </View>
    </View>
  );
}

// .plus-hero: the dark brown card with the star mark and the serif title
function PlusHero({ label, title, body, children }) {
  return (
    <Grad colors={['#25160D', '#5B2B13']} style={styles.hero}>
      <View style={styles.heroStar}><Icon name="star" size={64} color="#F2C979" strokeWidth={1.6} /></View>
      <Text style={styles.heroKicker}>{label}</Text>
      <Text style={styles.heroTitle}>{title}</Text>
      <Text style={styles.heroSub}>{body}</Text>
      {children}
    </Grad>
  );
}

function PrimaryCta({ label, onPress, busy }) {
  return (
    <PressScale onPress={onPress} disabled={busy} scaleTo={0.97} style={[styles.cta, busy && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={styles.ctaText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.85}>{busy ? 'Opening the store…' : label}</Text>{/* never cut off the price on small phones */}
    </PressScale>
  );
}

// Route: Profile → Account → Plan
export function PlansScreen() {
  const nav = useNav();
  return (
    <View style={k.screen}>
      <View style={styles.headerWrap}>
        <PageHeader title="BibleNestra Plus" subtitle="Go deeper" back onBack={() => nav.pop()} action={null} />
      </View>
      <ScrollView contentContainerStyle={[k.scroll, styles.routeScroll]} showsVerticalScrollIndicator={false}>
        <PlansContent />
      </ScrollView>
    </View>
  );
}

// First-run gate after onboarding: shown once, with "Continue free" in the header.
export function PlansGate({ onDone }) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.headerWrap}>
        <PageHeader
          title="BibleNestra Plus"
          subtitle="Go deeper"
          action={(
            <Tap onPress={() => onDone && onDone('free')} accessibilityLabel="Continue free" hitSlop={8} style={styles.headerFree}>
              <Text style={styles.headerFreeText}>Continue free</Text>
            </Tap>
          )}
        />
      </View>
      <ScrollView contentContainerStyle={[k.scroll, styles.gateScroll]} showsVerticalScrollIndicator={false}>
        <PlansContent gate onDone={onDone} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: d.ivory },
  headerWrap: { paddingHorizontal: 18 },
  routeScroll: { paddingTop: 4 },
  gateScroll: { paddingTop: 4 },
  wrap: { width: '100%', maxWidth: 520, alignSelf: 'center' },

  // Hero
  hero: { borderRadius: 28, padding: 24, minHeight: 240, justifyContent: 'flex-end', overflow: 'hidden' },
  heroStar: { position: 'absolute', right: 20, top: 20, opacity: 0.6 },
  heroKicker: { color: '#F6C29E', fontFamily: df.sansHeavy, fontSize: 10, letterSpacing: 1.4, textTransform: 'uppercase' },
  heroTitle: { color: '#FFFFFF', fontFamily: df.display, fontSize: 30, lineHeight: 36, letterSpacing: -0.8, marginTop: 8, marginBottom: 6, maxWidth: 300 },
  heroSub: { color: '#D8C3B4', fontFamily: df.sans, fontSize: 13, lineHeight: 20, marginTop: 4 },

  // Benefits
  benefits: { marginTop: 18 },
  benefit: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, borderBottomWidth: 1, borderBottomColor: d.line },
  benefitIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: d.lavender, alignItems: 'center', justifyContent: 'center' },
  benefitText: { flex: 1, minWidth: 0 },
  benefitTitle: { color: d.ink, fontFamily: df.displayBold, fontSize: 15 },
  benefitBody: { color: d.muted, fontFamily: df.sans, fontSize: 12, lineHeight: 17, marginTop: 2 },

  // Plan options (three cards, each with the trial label)
  plans: { flexDirection: 'row', gap: 8, marginTop: 18 },
  plan: { minHeight: 128, padding: 12, borderRadius: 18, borderWidth: 1, borderColor: d.line, backgroundColor: d.paper, justifyContent: 'flex-end', minWidth: 0 },
  planOn: { borderWidth: 2, borderColor: d.plum, backgroundColor: (isDarkScheme() ? '#2a1a10' : '#ffede3') },
  trialChip: { alignSelf: 'flex-start', marginBottom: 8, backgroundColor: d.plum, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  trialChipText: { color: '#FFFFFF', fontFamily: df.sansHeavy, fontSize: 9, letterSpacing: 0.4 },
  planLabel: { color: d.muted, fontFamily: df.sansBold, fontSize: 11, marginBottom: 2 },
  planPrice: { color: d.ink, fontFamily: df.displayBold, fontSize: 19, lineHeight: 24 },
  planPer: { color: d.muted, fontFamily: df.sans, fontSize: 11, marginTop: 1 },
  planNote: { color: d.muted, fontFamily: df.sans, fontSize: 10, marginTop: 2 },

  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 14, padding: 12, borderRadius: 14, backgroundColor: d.lavender },
  noticeText: { flex: 1, color: d.roseDark, fontFamily: df.sans, fontSize: 13, lineHeight: 18 },

  // CTA + footer
  cta: { marginTop: 18, minHeight: 56, paddingVertical: 8, borderRadius: 18, backgroundColor: d.plum, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18,
    ...Platform.select({
      web: { boxShadow: '0 14px 30px rgba(255,107,26,0.22)' },
      default: { shadowColor: d.plum, shadowOffset: { width: 0, height: 14 }, shadowOpacity: 0.22, shadowRadius: 22, elevation: 6 },
    }),
  },
  ctaText: { color: '#FFFFFF', fontFamily: df.sansBold, fontSize: 15, textAlign: 'center' },
  fine: { marginTop: 14, color: d.muted, fontFamily: df.sans, fontSize: 11, lineHeight: 17, textAlign: 'center', paddingHorizontal: 10 },
  footRow: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' },
  subCard: { marginTop: 14, borderRadius: 20, borderWidth: 1, borderColor: d.line, backgroundColor: d.paper, padding: 16 },
  subKicker: { fontFamily: df.sansHeavy, fontSize: 10, letterSpacing: 1.4, color: d.plum, marginBottom: 8 },
  subRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: d.line, gap: 12 },
  subLabel: { fontFamily: df.sans, fontSize: 13, color: d.muted },
  subValue: { fontFamily: df.sansBold, fontSize: 13, color: d.ink, flexShrink: 1, textAlign: 'right' },
  subNote: { fontFamily: df.sans, fontSize: 12, lineHeight: 18, color: d.muted, marginTop: 10 },
  confirmBox: { marginTop: 12 },
  confirmText: { fontFamily: df.sans, fontSize: 13, lineHeight: 19, color: d.ink },
  confirmRow: { flexDirection: 'row', gap: 10, justifyContent: 'center' },
  confirmBtn: { flex: 1, alignSelf: 'auto' },
  dangerBtn: { backgroundColor: '#C2410C', borderColor: '#C2410C' },
  outlineBtn: { height: 42, borderRadius: 14, borderWidth: 1, borderColor: d.line, backgroundColor: (isDarkScheme() ? 'rgba(17,17,17,0.78)' : 'rgba(255,255,255,0.78)'), alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 10, alignSelf: 'center' },
  outlineText: { color: d.ink, fontFamily: df.sansBold, fontSize: 12 },

  headerFree: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: d.line, backgroundColor: (isDarkScheme() ? 'rgba(17,17,17,0.78)' : 'rgba(255,255,255,0.78)'), alignItems: 'center', justifyContent: 'center' },
  headerFreeText: { color: d.plum, fontFamily: df.sansBold, fontSize: 12 },
});
