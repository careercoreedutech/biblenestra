// TRAINING VIDEOS (client round 5, items 2 and 14): "Watch & Learn". A library of training videos that the client hosts,
// and a detail page where a video is unlocked by watching a rewarded ad or paying its fee. Once unlocked, the full video
// plays here, with the learning materials link where the video has one. This is NOT the Watch & Earn coin system.
// Routes (App.js): 'Training' → TrainingLibraryScreen, 'TrainingVideo' → TrainingVideoScreen (params: { id }).
// The server decides everything: the app shows only the URLs the server returns after an unlock.
import React, { useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as WebBrowser from 'expo-web-browser';
import { useApi } from '../api/auth';
import { creditTrainingAd, startTrainingFee, useTrainingLibrary, useTrainingVideo } from '../api/training';
import { errorMessage } from '../api/client';
import { useAds } from '../ads/Ads';
import { useNav } from '../navigation';
import { Icon } from '../components/Icons';
import { Empty, Notice } from '../components/ui';
import { PaystackButton } from '../components/PaystackButton';
import { Grad, Tap, d, df, gradients, k, fillImage, PageHeader, SectionTitle } from '../design/sanctuary';

const AD_LABEL = 'Watch an ad to unlock';
const minutesOf = (sec) => `${Math.max(1, Math.round(Number(sec) / 60))} min`;

/** The one-line unlock summary on a card. */
function unlockLine(v) {
  if (v.unlocked) return 'Unlocked. Tap to watch';
  if (v.unlockMode === 'free') return 'Free to watch';
  const ad = v.unlockMode === 'ad' || v.unlockMode === 'ad_or_fee';
  const fee = v.unlockMode === 'fee' || v.unlockMode === 'ad_or_fee';
  const parts = [];
  if (ad) parts.push(v.adsRequired > 1 ? `Watch ${v.adsRequired} ads` : 'Watch an ad');
  if (fee && v.displayFee) parts.push(v.displayFee);
  return parts.length ? `Unlock: ${parts.join(' or ')}` : 'Locked';
}

/** Tile with a thumbnail, or the design's warm gradient when the video has none yet. */
function Thumb({ uri, children, style }) {
  return (
    <View style={[s.thumb, style]}>
      {uri ? <Image source={{ uri }} style={fillImage} resizeMode="cover" accessibilityIgnoresInvertColors /> : <Grad colors={gradients.hero} style={fillImage} />}
      {children}
    </View>
  );
}

function VideoCard({ v, onPress }) {
  return (
    <Tap onPress={onPress} style={s.card} accessibilityRole="button" accessibilityLabel={`${v.title}. ${unlockLine(v)}`}>
      <Thumb uri={v.thumbnailUrl}>
        <View style={s.playChip}>
          <Icon name={v.unlocked ? 'play' : 'lock'} size={16} color="#FFFFFF" fill={v.unlocked ? 'solid' : undefined} />
        </View>
        {v.durationSec > 0 ? (
          <View style={s.durationChip}><Text style={s.durationText}>{minutesOf(v.durationSec)}</Text></View>
        ) : null}
      </Thumb>
      <View style={s.cardBody}>
        <Text style={s.cardCategory} numberOfLines={1}>{(v.category || 'General').toUpperCase()}</Text>
        <Text style={s.cardTitle} numberOfLines={2}>{v.title}</Text>
        <Text style={[s.cardMeta, v.unlocked && s.cardMetaOpen]} numberOfLines={1}>{unlockLine(v)}</Text>
      </View>
    </Tap>
  );
}

/** Category chips. "All" first. */
function Chips({ items, value, onChange }) {
  const cats = ['All'];
  items.forEach((v) => { const c = v.category || 'General'; if (!cats.includes(c)) cats.push(c); });
  if (cats.length < 2) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
      {cats.map((c) => {
        const on = value === c;
        return (
          <Tap key={c} onPress={() => onChange(c)} style={[s.chip, on && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Show ${c}`}>
            <Text style={[s.chipText, on && s.chipTextOn]}>{c}</Text>
          </Tap>
        );
      })}
    </ScrollView>
  );
}

export function TrainingLibraryScreen() {
  const nav = useNav();
  const { items, error, loaded, online, reload } = useTrainingLibrary();
  const [cat, setCat] = useState('All');
  const shown = cat === 'All' ? items : items.filter((v) => (v.category || 'General') === cat);
  return (
    <View style={k.screen}>
      <PageHeader title="Watch & Learn" subtitle="Training videos" back onBack={() => nav.pop()} action={null} />
      <ScrollView contentContainerStyle={k.scroll}>
        <Text style={s.intro}>Short training videos to help you grow. Unlock a video by watching an ad or paying its fee. Once it is unlocked, you can watch the whole video.</Text>
        {!online ? <Notice text="Training videos need a connection to BibleNestra." /> : null}
        {online && !loaded ? <ActivityIndicator style={s.spinner} color={d.plum} /> : null}
        {online && loaded && error ? <Notice text={errorMessage(error, 'Could not load training videos. Pull to try again.')} /> : null}
        {online && loaded && !error && items.length === 0 ? (
          <Empty title="Training videos are coming soon" body="We are preparing teaching for you. Check back soon." />
        ) : null}
        {items.length > 0 ? <Chips items={items} value={cat} onChange={setCat} /> : null}
        {shown.length > 0 ? <SectionTitle eyebrow="Library" title={cat === 'All' ? 'All training' : cat} /> : null}
        {shown.map((v) => <VideoCard key={v.id} v={v} onPress={() => nav.push('TrainingVideo', { id: v.id })} />)}
        {items.length > 0 && shown.length === 0 ? <Text style={s.empty}>No videos in this category yet.</Text> : null}
        {online && loaded ? <Tap onPress={reload} style={s.reload} accessibilityRole="button" accessibilityLabel="Refresh the library"><Text style={s.reloadText}>Refresh</Text></Tap> : null}
      </ScrollView>
    </View>
  );
}

/** The player. Mounted only once the server has returned the video URL, so a locked video never starts a player. */
function Player({ url }) {
  const player = useVideoPlayer(url, (p) => { p.loop = false; });
  return <VideoView style={s.video} player={player} nativeControls allowsFullscreen allowsPictureInPicture={false} contentFit="contain" />;
}

export function TrainingVideoScreen({ params = {} }) {
  const nav = useNav();
  const api = useApi();
  const ads = useAds();
  const { video: v, error, loaded, online, reload } = useTrainingVideo(params.id);
  const [busy, setBusy] = useState(null); // 'ad' while an ad plays
  const [msg, setMsg] = useState(null);
  const unlocked = !!(v && v.unlocked);
  const opt = v && v.options ? v.options : { ad: { available: false }, fee: { available: false } };

  const watchAd = async () => {
    if (busy || !v) return;
    setBusy('ad');
    setMsg(null);
    try {
      const r = await ads.showRewarded({ purpose: `training:${v.id}`, loadTimeoutMs: 30000 });
      if (!r || !r.rewarded) {
        setMsg(r && r.error ? 'No ad is available right now. Try again in a moment.' : 'The ad closed early. Watch it to the end to unlock the video.');
        return;
      }
      const out = await creditTrainingAd(api, v.id);
      if (!out.credited) setMsg('That ad did not count this time. Try the next one.');
    } catch (e) {
      setMsg(errorMessage(e, 'Could not record that ad. Please try again.'));
    } finally {
      setBusy(null);
      reload();
    }
  };

  const openMaterials = () => {
    if (v && v.materialsUrl) WebBrowser.openBrowserAsync(v.materialsUrl).catch(() => setMsg('Could not open the learning materials.'));
  };

  let body;
  if (!online) body = <Notice text="Training videos need a connection to BibleNestra." />;
  else if (!loaded && !v) body = <ActivityIndicator style={s.spinner} color={d.plum} />;
  else if (!v) body = <Empty title="This video is not available" body={error ? 'We could not load it. Try again in a moment.' : 'It may have been taken down. Go back to the library.'} />;
  else body = null;

  return (
    <View style={k.screen}>
      <PageHeader title={v ? v.title : 'Training'} subtitle={v ? (v.category || 'General') : 'Watch & Learn'} back onBack={() => nav.pop()} action={null} />
      <ScrollView contentContainerStyle={k.scroll}>
        {body}
        {v ? (
          <View>
            <View style={s.playerWrap}>
              {unlocked && v.videoUrl ? <Player url={v.videoUrl} /> : (
                <Thumb uri={v.thumbnailUrl} style={{ height: '100%' }}>
                  <View style={s.lockedBadge}>
                    <Icon name="lock" size={22} color="#FFFFFF" />
                    <Text style={s.lockedText}>{unlocked ? 'Loading video' : 'Unlock to watch'}</Text>
                  </View>
                </Thumb>
              )}
            </View>
            <Text style={s.title}>{v.title}</Text>
            <Text style={s.meta}>{[v.durationSec > 0 ? minutesOf(v.durationSec) : null, v.category || 'General'].filter(Boolean).join(' · ')}</Text>
            {v.description ? <Text style={s.body}>{v.description}</Text> : null}

            {unlocked ? (
              <View style={s.card2}>
                <Text style={s.eyebrow}>UNLOCKED</Text>
                <Text style={s.cardTitle2}>You can watch the whole training.</Text>
                {v.materialsUrl ? (
                  <Tap onPress={openMaterials} style={s.secondary} accessibilityRole="button" accessibilityLabel="Open the learning materials">
                    <Icon name="book" size={16} color={d.plumDark} />
                    <Text style={s.secondaryText}>Learning materials</Text>
                  </Tap>
                ) : null}
              </View>
            ) : (
              <View style={s.card2}>
                <Text style={s.eyebrow}>UNLOCK THIS TRAINING</Text>
                <Text style={s.body2}>Unlock it once and keep watching. Choose one way below.</Text>
                {opt.ad.available ? (
                  <Tap onPress={watchAd} style={[s.primary, busy !== null && s.dim]} accessibilityRole="button" accessibilityLabel={AD_LABEL} accessibilityState={{ disabled: busy !== null }}>
                    <Icon name="play" size={16} color="#FFFFFF" fill="solid" />
                    <Text style={s.primaryText}>{busy === 'ad' ? 'Playing ad…' : AD_LABEL}</Text>
                  </Tap>
                ) : null}
                {opt.ad.available && opt.ad.adsRequired > 1 ? (
                  <Text style={s.meta}>{`Needs ${opt.ad.adsRequired} ads · ${opt.ad.adsWatched} of ${opt.ad.adsRequired} watched`}</Text>
                ) : null}
                {opt.fee.available ? (
                  <PaystackButton
                    method={opt.fee.method}
                    label={`Unlock for ${opt.fee.displayFee}`}
                    start={startTrainingFee(api, v.id)}
                    onSuccess={() => { setMsg(null); reload(); }}
                    style={s.feeButton}
                  />
                ) : null}
              </View>
            )}
            {msg ? <Text style={s.msg}>{msg}</Text> : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

export default TrainingLibraryScreen;

const s = StyleSheet.create({
  intro: { fontFamily: df.sans, fontSize: 13, lineHeight: 19, color: d.muted, marginTop: 4, marginBottom: 10 },
  spinner: { marginTop: 28 },
  chips: { gap: 8, paddingVertical: 6 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: d.line, backgroundColor: d.paper },
  chipOn: { backgroundColor: d.plum, borderColor: d.plum },
  chipText: { fontFamily: df.sansSemi, fontSize: 12, color: d.ink },
  chipTextOn: { color: '#FFFFFF' },
  card: { marginTop: 14, borderRadius: 18, overflow: 'hidden', backgroundColor: d.paper, borderWidth: 1, borderColor: d.line },
  thumb: { height: 150, backgroundColor: d.lavender, overflow: 'hidden' },
  playChip: { position: 'absolute', left: 12, bottom: 12, width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.42)', alignItems: 'center', justifyContent: 'center' },
  durationChip: { position: 'absolute', right: 12, bottom: 12, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, backgroundColor: 'rgba(0,0,0,0.55)' },
  durationText: { fontFamily: df.sansBold, fontSize: 11, color: '#FFFFFF' },
  cardBody: { padding: 14 },
  cardCategory: { fontFamily: df.sansBold, fontSize: 10, letterSpacing: 1.2, color: d.plum },
  cardTitle: { fontFamily: df.display, fontSize: 18, lineHeight: 23, color: d.ink, marginTop: 4 },
  cardMeta: { fontFamily: df.sansMedium, fontSize: 12, color: d.muted, marginTop: 6 },
  cardMetaOpen: { color: d.sageDark },
  empty: { fontFamily: df.sans, fontSize: 13, color: d.muted, marginTop: 16 },
  reload: { alignSelf: 'center', marginTop: 18, paddingVertical: 8, paddingHorizontal: 14 },
  reloadText: { fontFamily: df.sansSemi, fontSize: 13, color: d.plum },
  playerWrap: { height: 220, borderRadius: 18, overflow: 'hidden', backgroundColor: '#000', marginTop: 6 },
  video: { width: '100%', height: '100%' },

  lockedBadge: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 6 },
  lockedText: { fontFamily: df.sansBold, fontSize: 13, color: '#FFFFFF' },
  title: { fontFamily: df.display, fontSize: 24, lineHeight: 29, color: d.ink, marginTop: 16 },
  meta: { fontFamily: df.sansMedium, fontSize: 12, color: d.muted, marginTop: 6 },
  body: { fontFamily: df.sans, fontSize: 14, lineHeight: 21, color: d.ink, marginTop: 12 },
  card2: { marginTop: 18, borderRadius: 18, padding: 16, backgroundColor: d.paper, borderWidth: 1, borderColor: d.line, gap: 10 },
  eyebrow: { fontFamily: df.sansBold, fontSize: 10, letterSpacing: 1.4, color: d.plum },
  cardTitle2: { fontFamily: df.display, fontSize: 17, color: d.ink },
  body2: { fontFamily: df.sans, fontSize: 13, lineHeight: 19, color: d.muted },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 999, paddingVertical: 13, backgroundColor: d.plum },
  primaryText: { fontFamily: df.sansBold, fontSize: 14, color: '#FFFFFF' },
  secondary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 999, paddingVertical: 12, borderWidth: 1, borderColor: d.line, backgroundColor: d.paper },
  secondaryText: { fontFamily: df.sansSemi, fontSize: 14, color: d.plumDark },
  feeButton: { marginTop: 2 },
  dim: { opacity: 0.6 },
  msg: { fontFamily: df.sansMedium, fontSize: 13, color: d.roseDark, marginTop: 12 },
});
