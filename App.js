import React, { Component, memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, BackHandler, Dimensions, Easing, KeyboardAvoidingView, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { StoreProvider, StoreFreeze, useStore } from './src/store';
import { NavProvider, useNav, FocusCtx, EXIT_MS } from './src/navigation';
import TabBar from './src/components/TabBar';
import { applyDesignFonts } from './src/design/globalFont'; // FIGMA DESIGN: DM Sans for all interface text
applyDesignFonts();
import MiniPlayer from './src/components/MiniPlayer';
import NowPlayingSheet from './src/components/NowPlayingSheet';
import { ToastProvider } from './src/components/Toast';
import { NarrationProvider } from './src/audio/Narration';
import { AdsProvider, useAds } from './src/ads/Ads';
import { useAdBreaks } from './src/ads/breaks'; // INTERSTITIAL BREAKS (dev update v1, item 4)
import { usePlansLaunchGate, markPlansShown, usePlansResumeGate } from './src/ads/plansGate'; // AD NETWORKS: Plans page on every cold start (signed in, no Plus)
import { AdsBridge } from './src/ads/AdsBridge'; // ADS: authenticated transport for ad event logging
import { AuthGate } from './src/api/auth';
import { IntroGate } from './src/screens/IntroScreens';
import EngagementPopup from './src/components/EngagementPopup';
import { ChatLimitHost, useInviteLinks } from './src/components/ChatLimit'; // CHAT LIMITS: upgrade/invite prompt on CHAT_LIMIT_REACHED + invite deep links
import { PlansGate } from './src/screens/PlansScreen';
import { OnboardingScreen } from './src/screens/MoreScreens'; // first run: the onboarding flow (not lazy: shown before any push)

import { SyncProvider } from './src/api/sync';

import { colors, fonts, FONT_ASSETS, readerThemes } from './src/theme';
import { isDarkScheme } from './src/design/palette'; // APPEARANCE (item 14): status bar follows the chosen theme

import HomeScreen from './src/screens/HomeScreen';
import TodayScreen from './src/screens/TodayScreen';
import DiscoverScreen, { ChatListScreen, FeedScreen } from './src/screens/DiscoverScreen';
import BibleHomeScreen from './src/screens/BibleHomeScreen'; // FIGMA DESIGN: the Bible tab's home; the reader opens on top

import GodModeScreen from './src/screens/GodModeScreen';

import SocialsScreen from './src/screens/SocialsScreen';

import { useScripturePop } from './src/notifications/scripturePop';
import JourneyRoot from './src/journey/JourneyRoot'; // MY SCRIPTURE JOURNEY: reminders plan, queue flush, celebrations (mounted once below)
import { useSocialsDark, useSocialsImmersive } from './src/ui/chrome';
import { useBibleImmersive } from './src/ui/chrome'; // BIBLE FULL SCREEN: reader hides the tab bar
import { chromeShown, resetChrome, setBottomInset } from './src/ui/chrome'; // AUTO-HIDING NAVIGATION (X-style)

import { SplashView } from './src/components/BrandLogo'; // ONBOARDING: logo-only splash while the app really starts
import { EmbedViewerScreen } from './src/components/EmbedViewer'; // YOUTUBE LIVE: full-screen embeds for video links
import { useLivePushOpen } from './src/notifications/livePush'; // YOUTUBE LIVE
import { useBroadcastPushOpen } from './src/notifications/broadcastPush'; // BROADCASTS
import { useReminders } from './src/notifications/reminders'; // DISCOVER TOOLS (round 3)
import { AudioPlayerProvider } from './src/audio/Player'; // MEDIA LIBRARY: global audio player (continuous playback)
import { LibraryMiniBar } from './src/components/MiniPlayer'; // MEDIA LIBRARY

import { MembershipWelcomeGate } from './src/screens/MembershipGroupScreens'; // MEMBERSHIP GROUPS: MASTER CLASS + EXECUTIVE CLASS
import { useDailyMoments } from './src/notifications/daily'; // NOTIFICATIONS: daily moments (local, user's time zone)
import { useDeepLinks } from './src/notifications/deepLinks'; // NOTIFICATIONS + WIDGETS: biblenestra:// deep links
import { useGroupInviteLinks } from './src/notifications/deepLinks'; // CHAT GAPS: biblenestra://join/<code> → Join with a link
import { useMembershipInviteLinks } from './src/screens/PaymentReportScreens'; // PAYMENT VERIFICATION: Report a payment, membership invitation links
import { useChatPush } from './src/notifications/push'; // CHAT PUSH: tap opens the chat, Reply / Mark as read actions, per-chat tray tidy
import { useApi } from './src/api/auth'; // CHAT PUSH: authed request for notification actions
import { useHomeWidgets } from './src/widgets'; // WIDGETS: Android home-screen widgets (registers the widget task on import; no-op on web/iOS)

class ErrorBoundary extends Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('App caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={[styles.safe, styles.errorContainer]}>
          <Text style={styles.errorTitle}>Something went wrong</Text>
          <Text style={styles.errorText}>{this.state.error?.message || String(this.state.error)}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => this.setState({ hasError: false, error: null })}
          >
            <Text style={styles.retryText}>Reload App</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

// PERFORMANCE: pushed screens are required on first use (then cached), not at boot, so the app starts with
// only the four tabs and the shell in memory. Each loader returns the same component every time.
const ROUTE_LOADERS = {
  ExtraBooks: () => require('./src/screens/ExtraBooksScreens').ExtraBooksScreen,
  ExtraBook: () => require('./src/screens/ExtraBooksScreens').ExtraBookScreen,
  Websites: () => require('./src/screens/WebsitesScreens').WebsitesScreen,
  AddWebsite: () => require('./src/screens/WebsitesScreens').AddWebsiteScreen,
  WebsiteViewer: () => require('./src/screens/WebsitesScreens').WebsiteViewerScreen,
  WebsiteFeed: () => require('./src/screens/WebsiteIntegrationScreens').WebsiteFeedScreen,
  WebsiteArticle: () => require('./src/screens/WebsiteIntegrationScreens').WebsiteArticleScreen,
  WebsiteIntegration: () => require('./src/screens/WebsiteIntegrationScreens').WebsiteIntegrationScreen,
  WebsiteComposer: () => require('./src/screens/WebsiteIntegrationScreens').WebsiteComposerScreen,
  Bible: () => require('./src/screens/BibleScreen').default,
  Study: () => require('./src/screens/BibleScreen').StudyScreen,
  Factbook: () => require('./src/screens/BibleScreen').FactbookScreen,
  Search: () => require('./src/screens/BibleScreen').SearchScreen,
  Library: () => require('./src/screens/BibleScreen').LibraryScreen,
  Reading: () => require('./src/screens/GodModeScreen').ReadingScreen,
  BibleChat: () => require('./src/screens/GodModeScreen').BibleChatScreen,
  Companion: () => require('./src/screens/GodModeScreen').CompanionScreen,
  Exegesis: () => require('./src/screens/ExegesisScreen').default,
  Prayer: () => require('./src/screens/PrayerScreen').PrayerDetailScreen,
  NewPrayer: () => require('./src/screens/PrayerScreen').NewPrayerScreen,
  PrayerTab: () => require('./src/screens/PrayerScreen').default,
  PrayerWall: () => require('./src/screens/PrayerScreen').default,
  Communities: () => require('./src/screens/DiscoverScreen').CommunitiesScreen,
  Group: () => require('./src/screens/DiscoverScreen').GroupScreen,
  ChatList: () => require('./src/screens/ChatsHome').ChatsHomeScreen,
  NewGroup: () => require('./src/screens/ChatsHome').NewGroupScreen,
  Chat: () => require('./src/screens/DiscoverScreen').ChatScreen,
  Calendar: () => require('./src/screens/DiscoverScreen').CalendarScreen,
  ChatInfo: () => require('./src/screens/ChatInfoScreen').ChatInfoScreen,
  JoinGroup: () => require('./src/screens/ChatInfoScreen').JoinGroupScreen,
  SearchGroups: () => require('./src/screens/SearchGroupsScreen').SearchGroupsScreen,
  Priests: () => require('./src/screens/CareNetworkScreens').PriestsScreen,
  PriestProfile: () => require('./src/screens/CareNetworkScreens').PriestProfileScreen,
  PriestApply: () => require('./src/screens/CareNetworkScreens').PriestApplyScreen,
  CareInbox: () => require('./src/screens/CareNetworkScreens').CareInboxScreen,
  People: () => require('./src/screens/DiscoverScreen').PeopleScreen,
  Person: () => require('./src/screens/DiscoverScreen').PersonScreen,
  Care: () => require('./src/screens/DiscoverScreen').CareScreen,
  Wishes: () => require('./src/screens/DiscoverScreen').WishesScreen,
  Live: () => require('./src/screens/DiscoverScreen').LiveScreen,
  Learn: () => require('./src/screens/MoreScreens').LearnScreen,
  Plan: () => require('./src/screens/MoreScreens').PlanScreen,
  Lesson: () => require('./src/screens/MoreScreens').LessonScreen,
  SermonStudio: () => require('./src/screens/MoreScreens').SermonStudioScreen,
  Transcript: () => require('./src/screens/MoreScreens').TranscriptScreen,
  Create: () => require('./src/screens/MoreScreens').CreateScreen,
  Profile: () => require('./src/screens/MoreScreens').ProfileScreen,
  Onboarding: () => require('./src/screens/MoreScreens').OnboardingScreen,
  Plans: () => require('./src/screens/PlansScreen').PlansScreen,
  Contests: () => require('./src/screens/ContestsScreens').ContestsScreen,
  Contest: () => require('./src/screens/ContestsScreens').ContestScreen,
  ContestEntry: () => require('./src/screens/ContestsScreens').ContestEntryScreen,
  ContestSubmit: () => require('./src/screens/ContestsScreens').ContestSubmitScreen,
  Certificate: () => require('./src/screens/ContestsScreens').CertificateScreen,
  ContestOrganize: () => require('./src/screens/ContestOrganizeScreens').ContestOrganizeScreen,
  ContestEditor: () => require('./src/screens/ContestOrganizeScreens').ContestEditorScreen,
  ContestManage: () => require('./src/screens/ContestOrganizeScreens').ContestManageScreen,
  ContestJudge: () => require('./src/screens/ContestOrganizeScreens').ContestJudgeScreen,
  Battle: () => require('./src/screens/BattleScreens').BattleScreen,
  Concordance: () => require('./src/screens/ConcordanceScreen').default,
  ScripturePop: () => require('./src/screens/ScripturePopScreen').default,
  Jobs: () => require('./src/screens/JobsScreen').default,
  Chats: () => require('./src/screens/ChatsHome').ChatsHomeScreen,
  UserProfile: () => require('./src/screens/UserProfileScreen').default,
  EditProfile: () => require('./src/screens/EditProfileScreen').default,
  Activity: () => require('./src/screens/ActivityScreen').default,
  RecordingDetail: () => require('./src/screens/RecordScreens').RecordingDetailScreen,
  Reminders: () => require('./src/screens/RemindersScreen').default,
  Watch: () => require('./src/screens/WatchScreens').WatchScreen,
  YouTubeChannel: () => require('./src/screens/WatchScreens').YouTubeChannelScreen,
  FundMe: () => require('./src/screens/FundMeScreens').FundMeHomeScreen,
  Fundraiser: () => require('./src/screens/FundMeScreens').FundraiserScreen,
  FundraiserEdit: () => require('./src/screens/FundMeScreens').FundraiserEditScreen,
  FundraiserDonations: () => require('./src/screens/FundMeScreens').FundraiserDonationsScreen,
  Opportunities: () => require('./src/screens/OpportunitiesScreen').OpportunitiesScreen,
  OpportunityDetail: () => require('./src/screens/OpportunitiesScreen').OpportunityDetailScreen,
  MediaLibrary: () => require('./src/screens/MediaLibraryScreens').MediaLibraryScreen,
  MediaList: () => require('./src/screens/MediaLibraryScreens').MediaListScreen,
  MediaUpload: () => require('./src/screens/MediaLibraryScreens').MediaUploadScreen,
  BookReader: () => require('./src/screens/MediaLibraryScreens').BookReaderScreen,
  Books: () => require('./src/screens/BooksScreens').BooksScreen,
  BookDetail: () => require('./src/screens/BooksScreens').BookDetailScreen,
  BookRead: () => require('./src/screens/BooksScreens').BookReadScreen,
  AudioBook: () => require('./src/screens/BooksScreens').AudioBookScreen,
  YouTubeWatch: () => require('./src/screens/YouTubeWatchScreen').default,
  DailyVerse: () => require('./src/screens/DailyScreens').DailyVerseScreen,
  BlessingVideos: () => require('./src/screens/DailyScreens').BlessingVideosScreen,
  ChannelVideos: () => require('./src/screens/DailyScreens').ChannelVideosScreen,
  NotificationSettings: () => require('./src/screens/NotificationSettingsScreen').default,
  LessonPreview: () => require('./src/screens/LearnContentScreens').LessonPreviewScreen,
  DevotionalPreview: () => require('./src/screens/LearnContentScreens').DevotionalPreviewScreen,
  Memberships: () => require('./src/screens/MembershipScreens').MembershipsScreen,
  Membership: () => require('./src/screens/MembershipScreens').MembershipScreen,
  MembershipReviews: () => require('./src/screens/MembershipScreens').MembershipReviewsScreen,
  MembershipHome: () => require('./src/screens/MembershipScreens').MembershipHomeScreen,
  MyChannels: () => require('./src/screens/MembershipScreens').MyChannelsScreen,
  MembershipLibrary: () => require('./src/screens/MembershipScreens').MembershipLibraryScreen,
  MembershipMedia: () => require('./src/screens/MembershipGroupScreens').MembershipMediaScreen,
  MembershipMembers: () => require('./src/screens/MembershipGroupScreens').MembershipMembersScreen,
  MembershipAdmins: () => require('./src/screens/MembershipGroupScreens').MembershipAdminsScreen,
  MembershipSettings: () => require('./src/screens/MembershipGroupScreens').MembershipSettingsScreen,
  FundMeCredits: () => require('./src/screens/FundMeMoneyScreens').FundMeCreditsScreen,
  FundMeGiftCredits: () => require('./src/screens/FundMeMoneyScreens').FundMeGiftCreditsScreen,
  FundMeMoney: () => require('./src/screens/FundMeMoneyScreens').FundMeMoneyScreen,
  FundMePayoutAccount: () => require('./src/screens/FundMeMoneyScreens').FundMePayoutAccountScreen,
  FundMeMyDonations: () => require('./src/screens/FundMeMoneyScreens').FundMeMyDonationsScreen,
  FundMeReceipt: () => require('./src/screens/FundMeMoneyScreens').FundMeReceiptScreen,
  PayoutKyc: () => require('./src/screens/FundMeMoneyScreens').PayoutKycScreen,
  GiftStore: () => require('./src/screens/GiftScreens').GiftStoreScreen,
  GiftHistory: () => require('./src/screens/GiftScreens').GiftHistoryScreen,
  GiftEarnings: () => require('./src/screens/GiftScreens').GiftEarningsScreen,
  PortfolioHome: () => require('./src/screens/PortfolioScreens').PortfolioHomeScreen,
  PortfolioApply: () => require('./src/screens/PortfolioScreens').PortfolioApplyScreen,
  PortfolioTools: () => require('./src/screens/PortfolioScreens').PortfolioToolsScreen,
  PortfolioSettings: () => require('./src/screens/PortfolioScreens').PortfolioSettingsScreen,
  UserSearch: () => require('./src/screens/UserSearchScreen').UserSearchScreen,
  DatingProfileEdit: () => require('./src/screens/FindLoveScreens').DatingProfileEditScreen,
  DatingProfileView: () => require('./src/screens/FindLoveScreens').DatingProfileViewScreen,
  DatingChat: () => require('./src/screens/FindLoveScreens').DatingChatScreen,
  DatingPlans: () => require('./src/screens/FindLoveScreens').DatingPlansScreen,
  DatingBoost: () => require('./src/screens/FindLoveScreens').DatingBoostScreen,
  DatingSettings: () => require('./src/screens/FindLoveScreens').DatingSettingsScreen,
  DatingVerify: () => require('./src/screens/FindLoveScreens').DatingVerifyScreen,
  PaymentReport: () => require('./src/screens/PaymentReportScreens').PaymentReportScreen,
  MembershipInvite: () => require('./src/screens/PaymentReportScreens').MembershipInviteScreen,
  Journey: () => require('./src/screens/JourneyScreens').default,
  JourneySetup: () => require('./src/screens/JourneyScreens').JourneySetupScreen,
  JourneyGroups: () => require('./src/screens/JourneyGroupScreens').JourneyGroupsScreen,
  JourneyGroup: () => require('./src/screens/JourneyGroupScreens').JourneyGroupScreen,
  InviteFriends: () => require('./src/screens/InviteFriendsScreen').default,
  Wallet: () => require('./src/screens/WalletScreen').WalletScreen,
  FindLoveHub: () => require('./src/screens/FindLoveScreens').FindLoveHubScreen,
  CreatorPlan: () => require('./src/screens/CreatorPlanScreens').CreatorPlanScreen,
  CreatorWithdraw: () => require('./src/screens/CreatorPlanScreens').CreatorWithdrawScreen,
  MembershipHub: () => require('./src/screens/MembershipHubScreens').MembershipHubScreen,
  WatchEarn: () => require('./src/screens/WatchEarnScreen').default,
  Training: () => require('./src/screens/TrainingScreens').TrainingLibraryScreen,
  TrainingVideo: () => require('./src/screens/TrainingScreens').TrainingVideoScreen,
  Feed: () => SocialsScreen,
  Today: () => TodayScreen,
  Socials: () => SocialsScreen,
};
if (__DEV__) ROUTE_LOADERS.SignInPreview = () => require('./src/screens/SignInScreen').SignInPreviewScreen; // Dev-only: preview the online sign-in design without a Clerk key (/?route=SignInPreview)
const routeCache = {};
function routeComponent(name) {
  if (!(name in routeCache)) { const load = ROUTE_LOADERS[name]; routeCache[name] = load ? load() : null; }
  return routeCache[name];
}

// Gentle enter animation: pushed screens slide in from the right, tab switches cross-fade up.
function Transition({ kind, children, skip }) {
  const a = useRef(new Animated.Value(skip ? 1 : 0)).current;
  useEffect(() => {
    if (skip) return;
    Animated.timing(a, { toValue: 1, duration: kind === 'push' ? 280 : 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, []);
  const transform = kind === 'push'
    ? [{ translateX: a.interpolate({ inputRange: [0, 1], outputRange: [36, 0] }) }]
    : [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }];
  return <Animated.View style={{ flex: 1, opacity: a, transform }}>{children}</Animated.View>;
}

// A layer in the navigation stack. Pushed screens slide in from the right over the previous one,
// which shifts left and dims (iOS-style parallax); popped screens slide back out before unmounting.
function StackLayer({ entering, leaving, covered, initialCovered, children }) {
  const W = Dimensions.get('window').width;
  const x = useRef(new Animated.Value(entering ? 1 : 0)).current;
  const cover = useRef(new Animated.Value(initialCovered ? 1 : covered ? 1 : 0)).current;
  useEffect(() => {
    if (entering) Animated.timing(x, { toValue: 0, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web' }).start();
  }, []);
  useEffect(() => {
    if (leaving) Animated.timing(x, { toValue: 1, duration: EXIT_MS - 20, easing: Easing.inOut(Easing.cubic), useNativeDriver: Platform.OS !== 'web' }).start();
  }, [leaving]);
  useEffect(() => {
    Animated.timing(cover, { toValue: covered ? 1 : 0, duration: covered ? 360 : EXIT_MS - 20, easing: covered ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic), useNativeDriver: Platform.OS !== 'web' }).start();
  }, [covered]);
  const translateX = Animated.add(
    x.interpolate({ inputRange: [0, 1], outputRange: [0, W] }),
    cover.interpolate({ inputRange: [0, 1], outputRange: [0, -W * 0.26] }),
  );
  return (
    <Animated.View
      pointerEvents={covered || leaving ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, { transform: [{ translateX }] }, (entering || leaving) && styles.layerShadow]}
    >
      <StoreFreeze frozen={covered || leaving}><FocusCtx.Provider value={!covered && !leaving}>{children}</FocusCtx.Provider></StoreFreeze>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: cover.interpolate({ inputRange: [0, 1], outputRange: [0, 0.16] }) }]}
      />
    </Animated.View>
  );
}

// The four tabs. Memoised: a tab has no props, so a re-render of Root does not re-render it.
const TABS = {
  Today: memo(TodayScreen),
  Bible: memo(BibleHomeScreen),
  Discover: memo(DiscoverScreen),
  Socials: memo(SocialsScreen),
};

// One pushed screen (or the tab under it). Memoised on its route name and params, so Root re-rendering for an
// unrelated store change does not re-render the screen (its own store subscription still does, unless frozen).
const LayerScreen = memo(function LayerScreen({ name, params, tab }) {
  const Comp = routeComponent(name);
  const Fallback = TABS[tab];
  return <View style={{ flex: 1, backgroundColor: colors.screen }}>{Comp ? <Comp params={params} /> : <Fallback />}</View>;
});

function Root() {
  const { state, ready, dispatch } = useStore();
  const nav = useNav();
  const socialsDark = useSocialsDark();
  const socialsImmersive = useSocialsImmersive(); // Videos section: hide the tab bar + mini-player
  const bibleImmersive = useBibleImmersive(); // BIBLE FULL SCREEN: tab bar slides away while reading
  const [tab, setTab] = useState('Today');
  // stable callbacks for the memoised tab bar
  const openFindLove = useCallback(() => nav.push('FindLoveHub'), [nav.push]);
  const changeTab = useCallback((t) => { nav.reset(); setTab(t); }, [nav.reset]);
  // AUTO-HIDING NAVIGATION: tab bar height (the dock's travel) and the bottom safe area; bars come back on every tab
  // change and whenever a screen is pushed or popped
  const safeInsets = useSafeAreaInsets();
  const [tabBarH, setTabBarH] = useState(84);
  const navDepth = nav.stack.length;
  useEffect(() => { resetChrome(); }, [tab, navDepth]);
  // Scripture pop-ups: keep the next couple of days scheduled; open the verse when one is tapped
  useScripturePop(ready ? state.scripturePop : null, nav);
  // INTERSTITIAL BREAKS (dev update v1, item 4): foreground-time break after the admin interval; held back on reading/recording/prayer/checkout screens
  const adTop = nav.stack[nav.stack.length - 1];
  const ads = useAds();
  useAdBreaks(adTop ? adTop.name : `tab:${tab}`, ads.showInterstitial);
  useReminders(nav); // DISCOVER TOOLS (round 3): reminders + daily verse (local notifications)
  useLivePushOpen(nav); // YOUTUBE LIVE: tapping a LIVE NOW push opens the Watch screen
  useBroadcastPushOpen(nav); // BROADCASTS: tapping an official-message push opens it in Activity
  useDailyMoments(nav); // NOTIFICATIONS: schedule the chosen daily moments + open their screen when tapped
  useDeepLinks(nav); // NOTIFICATIONS + WIDGETS: biblenestra://daily, //prayer, //bible … open their screens
  useMembershipInviteLinks(nav); // PAYMENT VERIFICATION: biblenestra://membership-invite?token=… opens the invitation screen
  useGroupInviteLinks(nav); // CHAT GAPS: group invite links (/g/<code> landing page → app) open the join screen prefilled
  useHomeWidgets(state, ready); // WIDGETS: redraw Android widgets when reading progress / the day changes
  useInviteLinks(); // CHAT LIMITS: biblenestra://invite/<code> → POST /me/referral once signed in
  const chatPushApi = useApi(); // CHAT PUSH
  useChatPush(nav, chatPushApi.online ? chatPushApi.request : null); // CHAT PUSH: open chat on tap, Reply / Mark as read from the notification
  // Android hardware back pops the in-app stack before leaving the app
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (nav.stack.length) { nav.pop(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [nav.stack.length]);
  // Keep the tab screen mounted only while a transition is running (so it can be seen sliding),
  // then unmount it under pushed screens so its media/effects stop.
  const sig = nav.rendered.map((e) => e.key + (e.leaving ? '~' : '')).join('|');
  const sigRef = useRef(sig);
  const changedAt = useRef(0);
  if (sigRef.current !== sig) { sigRef.current = sig; changedAt.current = Date.now(); }
  const [, force] = useState(0);
  useEffect(() => { const t = setTimeout(() => force((n) => n + 1), 460); return () => clearTimeout(t); }, [sig]);
  // First-run taps: the Plus offer waits until the next launch for someone who onboarded in this one
  const onboardedAtLaunch = useRef(null);
  if (ready && onboardedAtLaunch.current === null) onboardedAtLaunch.current = !!state.onboarded;
  // AD NETWORKS: the Plans page opens on every cold start for signed-in users without Plus (admin: extras.plansPage)
  const plansDecision = usePlansLaunchGate({ ready, onboarded: !!state.onboarded, signedIn: !!chatPushApi.online, premium: !!state.premium });
  const [plansDone, setPlansDone] = useState(false);
  const plansBusy = useRef(false);
  const onPlansDone = async (reason) => {
    if (plansBusy.current) return;
    plansBusy.current = true;
    markPlansShown();
    // "Continue free" (or close) → an interstitial through the ad chain, then the app continues
    if (reason === 'free') { try { await ads.showInterstitial({ surface: 'other', placement: 'plans_exit', ignoreCaps: true, loadTimeoutMs: 8000 }); } catch (e) { /* no ad: continue */ } }
    dispatch({ type: 'set', patch: { plansSeen: true } });
    setPlansDone(true);
    plansBusy.current = false;
  };
  // PLANS ON RETURN (client, 28 Nov): back in the app after a while → the Plans page again, laid over the app so
  // nothing the member was doing is lost; "Continue free" → one interstitial, then the app as they left it.
  const [resumePlans, dismissResumePlans] = usePlansResumeGate({ ready, onboarded: !!state.onboarded, signedIn: !!chatPushApi.online, premium: !!state.premium });
  const resumeBusy = useRef(false);
  const onResumePlansDone = async (reason) => {
    if (resumeBusy.current) return;
    resumeBusy.current = true;
    dismissResumePlans();
    if (reason === 'free') { try { await ads.showInterstitial({ surface: 'other', placement: 'plans_exit', ignoreCaps: true, loadTimeoutMs: 8000 }); } catch (e) { /* no ad: continue */ } }
    resumeBusy.current = false;
  };
  const plansPending = plansDecision === null && ready && !!state.onboarded && !!chatPushApi.online && !state.premium;
  if (!ready) return <SplashView />; // ONBOARDING: same logo splash while the saved state loads
  if (!state.onboarded) return <OnboardingScreen />;
  if (plansPending) return <SplashView />; // the one-off launch check is a moment long: wait for it, no flicker of the app
  if (plansDecision === true && !plansDone && !state.premium) return <PlansGate onDone={onPlansDone} />; // Plus members never see it
  const top = nav.stack[nav.stack.length - 1];
  const animating = Date.now() - changedAt.current < 440;
  const Tab = TABS[tab];
  const showBase = true; // tab stays mounted under pushed screens (keeps scroll + state); media pauses via FocusCtx
  const layers = (
    <View style={{ flex: 1 }}>
      {showBase ? (
        <StackLayer key={'tab-' + tab} covered={!!top} initialCovered={!top && nav.rendered.length > 0}>
          <Transition kind="tab" skip={nav.rendered.length > 0}><Tab /></Transition>
        </StackLayer>
      ) : null}
      {nav.rendered.map((e) => {
        const liveIdx = nav.stack.indexOf(e);
        const covered = !e.leaving && liveIdx > -1 && liveIdx < nav.stack.length - 1;
        return (
          <StackLayer key={e.key} entering leaving={!!e.leaving} covered={covered}>
            <LayerScreen name={e.name} params={e.params} tab={tab} />
          </StackLayer>
        );
      })}
    </View>
  );
  const socialRoute = top && (top.name === 'Socials' || top.name === 'Feed');
  // Socials: light Facebook-style feed, dark only while the full-screen Videos reels are showing
  const isSocials = ((tab === 'Socials' && !top) || socialRoute) && socialsDark;
  // The Bible tab follows the reader theme (Paper / Sepia / Night) so the chrome matches the page.
  const reader = null; // FIGMA DESIGN: the Bible tab is now the ivory Bible home; reader themes apply inside the pushed reader
  const pageBg = isSocials ? '#000000' : reader ? reader.bg : colors.screen;
  const variant = isSocials ? 'dark' : reader && reader.key !== 'paper' ? reader.key : 'light';
  const lightStatus = isSocials || (reader && reader.dark) || isDarkScheme();
  const immersive = socialsImmersive && tab === 'Socials' && !top;
  // AUTO-HIDING NAVIGATION: how far the dock travels to leave the screen (the tab bar plus the bottom safe-area strip
  // when this SafeAreaView pads the bottom edge, so no sliver of the bar stays visible)
  const padsBottom = !(isSocials && !socialRoute && !immersive);
  const dockInset = padsBottom ? safeInsets.bottom : 0;
  // (a pushed Socials/Feed route keeps the dark chrome; the tab bar is hidden under pushed routes anyway)
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: pageBg }]} edges={isSocials && !socialRoute && !immersive ? ['top'] : ['top', 'bottom']}>
      <StatusBar style={lightStatus ? 'light' : 'dark'} />
      <View style={{ flex: 1, backgroundColor: pageBg }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {layers}
        </KeyboardAvoidingView>
        <JourneyRoot />{/* MY SCRIPTURE JOURNEY: reminders plan, queue flush, achievement celebrations (renders nothing until one is due) */}
        {!top && !immersive ? (
          // AUTO-HIDING NAVIGATION (X-style): on the four tabs the mini-player and the tab bar float over the page in one
          // dock. Scrolling down slides the tab bar away (the mini-player follows it to the bottom edge), scrolling up or
          // stopping brings it back (src/ui/chrome.js). Tab screens pad their content by the dock's height (useBottomInset).
          <Animated.View
            pointerEvents="box-none"
            onLayout={(e) => setBottomInset(e.nativeEvent.layout.height)}
            style={[styles.dock, { transform: [{ translateY: chromeShown.interpolate({ inputRange: [0, 1], outputRange: [tabBarH + dockInset, 0] }) }] }]}
          >
            <MiniPlayer bg={pageBg} />
            {tab === 'Bible' ? <LibraryMiniBar bg={pageBg} /> : null}
            <View onLayout={(e) => { const hh = Math.round(e.nativeEvent.layout.height); if (hh && hh !== tabBarH) setTabBarH(hh); }}>
              <TabBar active={tab} variant={variant} hidden={tab === 'Bible' && bibleImmersive} onCreate={openFindLove} onChange={changeTab} />
            </View>
          </Animated.View>
        ) : (
          <>
            {!immersive && !(top && top.name === 'Bible') ? <MiniPlayer bg={top ? colors.screen : pageBg} /> : null}
            {top && top.name === 'Bible' ? <LibraryMiniBar bg={pageBg} /> : null}{/* MEDIA LIBRARY: library audio keeps its bar in the Bible reader */}
          </>
        )}
        <NowPlayingSheet />
        {onboardedAtLaunch.current ? <EngagementPopup /> : null}{/* not on the very first launch: new users reach Today in few taps */}
        <ChatLimitHost />{/* CHAT LIMITS: subscription prompt when a free user hits the 5-chat limit */}
        <MembershipWelcomeGate />{/* MEMBERSHIP GROUPS: a new member's welcome pop-up, once per group */}
        {resumePlans ? <View style={styles.plansOverlay}><PlansGate onDone={onResumePlansDone} /></View> : null}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  if (!fontsLoaded && !fontError) {
    return <SplashView />; // ONBOARDING: logo-only splash while fonts load (real work, no added delay)
  }
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <ErrorBoundary>
        <StoreProvider>
          <NavProvider>
            <NarrationProvider>
              <ToastProvider>
                <AdsProvider>
                  {/* online mode: Clerk sign-in gate + API sync (local mode: pass-through) */}
                  {/* first launch: four intro screens before sign-in */}
                  <IntroGate>
                    <AuthGate>
                      <SyncProvider>
                        <AdsBridge />
                        <AudioPlayerProvider>{/* MEDIA LIBRARY: playback continues across every screen */}
                        <Root />
                        </AudioPlayerProvider>
                      </SyncProvider>
                    </AuthGate>
                  </IntroGate>
                </AdsProvider>
              </ToastProvider>
            </NarrationProvider>
          </NavProvider>
        </StoreProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 }, // AUTO-HIDING NAVIGATION: floats over the page
  plansOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 1000, elevation: 1000 }, // PLANS ON RETURN: over everything
  layerShadow: Platform.select({
    web: { boxShadow: '-8px 0 24px rgba(21,23,43,0.14)' },
    default: { shadowColor: '#000000', shadowOffset: { width: -6, height: 0 }, shadowOpacity: 0.14, shadowRadius: 16, elevation: 12 },
  }),
  safe: { flex: 1, backgroundColor: colors.screen },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.screen },
  errorContainer: { padding: 24, justifyContent: 'center', alignItems: 'center' },
  errorTitle: { color: colors.fg, fontFamily: fonts.serifBold, fontSize: 22, marginBottom: 10 },
  errorText: { color: colors.muted, fontSize: 13, marginBottom: 22, textAlign: 'center', lineHeight: 19 },
  retryBtn: { backgroundColor: colors.primary, paddingVertical: 12, paddingHorizontal: 26, borderRadius: 999 },
  retryText: { color: colors.primaryFg, fontWeight: '700', fontSize: 14 },
});
