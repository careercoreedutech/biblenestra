// SOCIALS > MUSIC: worship and song audio from the media library ("Worship & Songs" category).
// Uses the library API (src/api/library.js) and the one global player (src/audio/Player.js): no second player.
// The list hides with the Socials header on scroll (src/ui/chrome.js) and pads by the header height on top and the
// floating tab bar at the bottom.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Icon } from '../Icons';
import { colors, fonts, radius } from '../../theme';
import { gradients } from '../../design/sanctuary';
import { useLibraryApi, toTrack, fmtDuration } from '../../api/library';
import { errorMessage } from '../../api/client';
import { useAudioPlayer } from '../../audio/Player';
import { useNav } from '../../navigation';
import { onChromeScroll, showChrome, useBottomInset } from '../../ui/chrome';

const CATEGORY = 'worship'; // slug of "Worship & Songs" (audio) in media_categories
const PAGE = 30;

function Cover({ uri }) {
  return (
    <View style={styles.cover}>
      {uri ? (
        <Image source={{ uri }} style={styles.coverImg} resizeMode="cover" />
      ) : (
        <LinearGradient colors={gradients.orange} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.coverImg}>
          <View style={styles.coverIcon}>
            <Icon name="music" size={20} color="#FFFFFF" />
          </View>
        </LinearGradient>
      )}
    </View>
  );
}

function TrackRow({ item, onPlay, on }) {
  const meta = [item.artist || (item.owner && item.owner.displayName) || null, item.durationSec ? fmtDuration(item.durationSec) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable onPress={onPlay} style={[styles.row, on && styles.rowOn]} accessibilityRole="button" accessibilityLabel={`Play ${item.title}`}>
      <Cover uri={item.coverUrl} />
      <View style={styles.rowText}>
        <Text style={[styles.title, on && styles.titleOn]} numberOfLines={2}>{item.title}</Text>
        {meta ? <Text style={styles.sub} numberOfLines={1}>{meta}</Text> : null}
        {on ? <Text style={styles.nowPlaying} numberOfLines={1}>Now playing</Text> : null}
      </View>
      <View style={[styles.playBtn, on && styles.playBtnOn]}>
        <Icon name="play" size={14} color={on ? '#FFFFFF' : colors.primary} strokeWidth={2.2} />
      </View>
    </Pressable>
  );
}

export default function SocialsMusic({ headerH = 0, listRef }) {
  const lib = useLibraryApi();
  const player = useAudioPlayer();
  const nav = useNav();
  const dockH = useBottomInset();
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const cursorRef = useRef(null);
  const busyRef = useRef(false);
  const reqRef = useRef(0);

  const load = useCallback(async (more) => {
    if (!lib.online) return;
    if (more && (!cursorRef.current || busyRef.current)) return;
    const id = ++reqRef.current;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const r = await lib.list({
        kind: 'audio', scope: 'library', category: CATEGORY, q: q.trim(), limit: PAGE,
        cursor: more ? cursorRef.current : undefined,
      });
      if (id !== reqRef.current) return;
      cursorRef.current = r.cursor || null;
      setItems((cur) => (more && cur ? [...cur, ...r.items] : r.items));
    } catch (e) {
      if (id !== reqRef.current) return;
      setErr(errorMessage(e));
      setItems((cur) => cur || []);
    } finally {
      if (id === reqRef.current) { busyRef.current = false; setBusy(false); }
    }
  }, [lib, q]);

  // Opening the segment brings the header back (the list starts at the top, so no scroll event would)
  useEffect(() => { showChrome(); }, []);

  // First page on mount / when online, and a short debounce while typing a search
  useEffect(() => {
    if (!lib.online) return undefined;
    cursorRef.current = null;
    const t = setTimeout(() => load(false), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, lib.online]);

  const playAt = (index) => {
    const it = items[index];
    if (!it) return;
    if (Array.isArray(it.chapters) && it.chapters.length > 1) { nav.push('AudioBook', { id: it.id }); return; }
    const playable = items.filter((x) => x.kind === 'audio' && !(Array.isArray(x.chapters) && x.chapters.length > 1));
    const start = Math.max(0, playable.findIndex((x) => x.id === it.id));
    player.playQueue(playable.map(toTrack), start, { category: CATEGORY });
  };

  if (!lib.online) {
    return (
      <View style={[styles.center, { paddingTop: headerH + 24 }]}>
        <Text style={styles.emptyTitle}>Sign in to listen</Text>
        <Text style={styles.emptyBody}>Worship and song recordings stream from BibleNestra's servers, so they need an online account.</Text>
      </View>
    );
  }

  const header = (
    <View style={styles.searchWrap}>
      <View style={styles.search}>
        <Icon name="search" size={16} color={colors.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search worship songs"
          placeholderTextColor={colors.muted}
          style={styles.searchInput}
          returnKeyType="search"
          accessibilityLabel="Search worship songs"
        />
      </View>
    </View>
  );

  const empty = items === null ? (
    <View style={styles.center}>
      <ActivityIndicator color={colors.primary} />
    </View>
  ) : err ? (
    <View style={styles.center}>
      <Text style={styles.emptyTitle}>Couldn't load songs</Text>
      <Text style={styles.emptyBody}>{err}</Text>
    </View>
  ) : (
    <View style={styles.center}>
      <Text style={styles.emptyTitle}>{q ? 'No matches' : 'No worship songs yet'}</Text>
      <Text style={styles.emptyBody}>
        {q ? `Nothing matches "${q.trim()}" in worship and songs.` : 'Worship and song recordings from the Audio Library will show up here as they are added.'}
      </Text>
    </View>
  );

  return (
    <FlatList
      ref={listRef}
      data={items || []}
      keyExtractor={(it) => String(it.id)}
      renderItem={({ item, index }) => (
        <TrackRow item={item} on={player.isCurrent(item.id)} onPlay={() => playAt(index)} />
      )}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={busy && items && items.length ? <ActivityIndicator style={styles.more} color={colors.primary} /> : null}
      onEndReached={() => load(true)}
      onEndReachedThreshold={0.6}
      onScroll={(e) => {
        const n = e.nativeEvent;
        onChromeScroll(n.contentOffset.y, n.contentSize && n.contentSize.height, n.layoutMeasurement && n.layoutMeasurement.height); // AUTO-HIDE
      }}
      scrollEventThrottle={16}
      contentContainerStyle={[styles.content, { paddingTop: headerH + 8, paddingBottom: 28 + dockH }]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.list}
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.screen },
  content: { paddingHorizontal: 16, flexGrow: 1 },
  searchWrap: { paddingTop: 4, paddingBottom: 12 },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surface, borderWidth: 1,
    borderColor: colors.border, borderRadius: radius.pill, paddingHorizontal: 14, height: 44,
  },
  searchInput: { flex: 1, fontFamily: fonts.sans, fontSize: 15, color: colors.fg, height: 42, outlineStyle: 'none' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 10, marginBottom: 8,
    borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  rowOn: { borderColor: colors.primary },
  cover: { width: 56, height: 56, borderRadius: 10, overflow: 'hidden' },
  coverImg: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  coverIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.18)' },
  rowText: { flex: 1, minWidth: 0 },
  title: { fontFamily: fonts.sans, fontSize: 15, fontWeight: '700', color: colors.fg },
  titleOn: { color: colors.primary },
  sub: { fontFamily: fonts.sans, fontSize: 13, color: colors.muted, marginTop: 2 },
  nowPlaying: { fontFamily: fonts.sans, fontSize: 11, fontWeight: '700', color: colors.primary, marginTop: 3, textTransform: 'uppercase', letterSpacing: 0.6 },
  playBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.raised, borderWidth: 1, borderColor: colors.border,
  },
  playBtnOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  emptyTitle: { fontFamily: fonts.serif, fontSize: 20, color: colors.fg, textAlign: 'center' },
  emptyBody: { fontFamily: fonts.sans, fontSize: 14, color: colors.muted, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  more: { paddingVertical: 16 },
});
