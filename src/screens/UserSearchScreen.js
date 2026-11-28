// USER SEARCH (Socials header › search icon): find a member by username. Exact username match first, then partial
// suggestions. Tap a row for a profile preview with Open profile and Message. Server: GET /people (lib: conversations.js).
// SOCIALS SEARCH (client, 28 Nov): a People | Posts switch. Posts search words, #topics and authors (GET /posts/search);
// a result shows the text and first photo here, and a tap opens the post in the feed (Socials › params.postId).
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNav } from '../navigation';
import { useApi } from '../api/auth';
import { useToast } from '../components/Toast';
import { errorMessage } from '../api/client';
import { DScreen, DInput, DCard, DButton } from '../design/profile/parts';
import { d, df } from '../design/sanctuary';
import { SocialAvatar } from '../components/social/FeedCard';
import { Empty } from '../components/ui';
import { useOpenProfile } from '../components/social/profileNav';
import { linkByHandle } from '../api/contacts'; // USERNAME CONTACTS: an exact @username match skips the free chat slots

const cleanTerm = (s) => String(s || '').trim().replace(/^@+/, '').trim();
const ago = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 60) return `${m || 1}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
};

export function UserSearchScreen() {
  const nav = useNav();
  const api = useApi();
  const toast = useToast();
  const openProfile = useOpenProfile();
  const [text, setText] = useState('');
  const [state, setState] = useState({ loading: false, items: [], error: null, term: '' });
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const [mode, setMode] = useState('people'); // 'people' | 'posts'
  const [posts, setPosts] = useState({ loading: false, items: [], error: null, term: '' });
  const pseq = useRef(0);

  const term = cleanTerm(text);
  useEffect(() => {
    setSelected(null);
    if (!term) { setState({ loading: false, items: [], error: null, term: '' }); return undefined; }
    if (!api.online) { setState({ loading: false, items: [], error: 'Sign in to search members', term }); return undefined; }
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, term }));
    const t = setTimeout(() => {
      api.request('GET', `/people?q=${encodeURIComponent(term)}`)
        .then((r) => { if (mine === seq.current) setState({ loading: false, items: (r && r.items) || [], error: null, term }); })
        .catch((e) => { if (mine === seq.current) setState({ loading: false, items: [], error: errorMessage(e, 'Search failed'), term }); });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, api.online]);

  // POSTS: words, #topic or an author's name / @username (the server keeps the "@" or "#" meaning)
  const postTerm = String(text || '').trim();
  useEffect(() => {
    if (mode !== 'posts') return undefined;
    if (postTerm.replace(/^[#@]+/, '').length < 2) { setPosts({ loading: false, items: [], error: null, term: '' }); return undefined; }
    if (!api.online) { setPosts({ loading: false, items: [], error: 'Sign in to search posts', term: postTerm }); return undefined; }
    const mine = ++pseq.current;
    setPosts((x) => ({ ...x, loading: true, term: postTerm }));
    const t = setTimeout(() => {
      api.request('GET', `/posts/search?q=${encodeURIComponent(postTerm)}`)
        .then((r) => { if (mine === pseq.current) setPosts({ loading: false, items: (r && r.items) || [], error: null, term: postTerm }); })
        .catch((e) => { if (mine === pseq.current) setPosts({ loading: false, items: [], error: errorMessage(e, 'Search failed'), term: postTerm }); });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postTerm, mode, api.online]);

  // exact username first (matchRank 0 from the server), then the partial matches in server order
  const exact = state.items.filter((p) => p.matchRank === 0 || (p.handle && p.handle.toLowerCase() === term.toLowerCase()));
  const partial = state.items.filter((p) => !exact.includes(p));

  const message = async (p) => {
    if (!api.online) return;
    setBusy(true);
    try {
      await linkByHandle(api, p); // USERNAME CONTACTS (exact matches only), same as the Chats search
      const r = await api.request('POST', '/conversations/dm', { userId: p.id });
      nav.push('Chat', { id: r.id, to: p.displayName, userId: p.id });
    } catch (e) {
      if (e && e.code === 'CHAT_LIMIT_REACHED') return; // the upgrade prompt opens instead of a toast
      toast.show(errorMessage(e, 'Couldn’t open the chat'), { tone: 'error', icon: 'x' });
    } finally { setBusy(false); }
  };

  const row = (p, key) => (
    <Pressable key={key} onPress={() => setSelected(p)} accessibilityRole="button" accessibilityLabel={`${p.displayName}, @${p.handle}`} style={[s.row, selected && selected.id === p.id && s.rowOn]}>
      <SocialAvatar name={p.displayName} uri={p.avatarUrl} size={40} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.name} numberOfLines={1}>{p.displayName || 'Believer'}</Text>
        <Text style={s.handle} numberOfLines={1}>{p.handle ? `@${p.handle}` : ' '}</Text>
      </View>
    </Pressable>
  );

  let results;
  if (!term) results = <Empty title="Find a member" body="Type a username, for example @grace. Exact matches show first." />;
  else if (state.loading && !state.items.length) results = <ActivityIndicator style={{ marginTop: 28 }} color={d.plum} />;
  else if (state.error) results = <Empty title="Couldn’t search" body={state.error} />;
  else if (!state.items.length) results = <Empty title="No members found" body={`Nobody matches “${term}” yet. Check the spelling of the username.`} />;
  else results = (
    <>
      {exact.length ? <Text style={s.label}>Exact match</Text> : null}
      {exact.map((p) => row(p, 'e' + p.id))}
      {partial.length ? <Text style={s.label}>{exact.length ? 'Similar members' : 'Suggestions'}</Text> : null}
      {partial.map((p) => row(p, 'p' + p.id))}
    </>
  );

  const preview = selected ? (
    <DCard style={{ marginTop: 14 }}>
      <View style={s.previewHead}>
        <SocialAvatar name={selected.displayName} uri={selected.avatarUrl} size={64} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.previewName} numberOfLines={1}>{selected.displayName || 'Believer'}</Text>
          <Text style={s.handle} numberOfLines={1}>{selected.handle ? `@${selected.handle}` : ''}</Text>
          {selected.church ? <Text style={s.meta} numberOfLines={1}>{selected.church}</Text> : null}
        </View>
      </View>
      {selected.bio || selected.headline ? <Text style={s.bio} numberOfLines={3}>{selected.bio || selected.headline}</Text> : null}
      <View style={s.actions}>
        <DButton small style={{ flex: 1 }} label="Open profile" onPress={() => openProfile({ userId: selected.id, name: selected.displayName, handle: selected.handle })} />
        <DButton small style={{ flex: 1 }} label={busy ? 'Opening…' : 'Message'} disabled={busy || !api.online} onPress={() => message(selected)} />
      </View>
    </DCard>
  ) : null;

  const postRow = (p) => {
    const a = p.author || {};
    const media = p.video ? 'Video' : p.embed ? 'Video link' : (p.images || []).length ? 'Photo' : null;
    return (
      <Pressable key={p.id} onPress={() => nav.push('Socials', { postId: p.id })} accessibilityRole="button" accessibilityLabel={`Post by ${a.displayName || 'a member'}`} style={s.post}>
        <View style={s.postHead}>
          <SocialAvatar name={a.displayName} uri={a.avatarUrl} size={32} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.name} numberOfLines={1}>{a.displayName || 'Believer'}</Text>
            <Text style={s.meta} numberOfLines={1}>{[a.handle ? `@${a.handle}` : null, p.createdAt ? ago(p.createdAt) : null, p.kind].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>
        {p.text ? <Text style={s.postText} numberOfLines={8}>{p.text}</Text> : null}
        {(p.images || [])[0] && p.images[0].url ? <Image source={{ uri: p.images[0].url }} style={s.postImg} resizeMode="cover" /> : null}
        <Text style={s.meta} numberOfLines={1}>{[media, `${p.likes || 0} reactions`, `${p.comments || 0} comments`].filter(Boolean).join(' · ')}</Text>
      </Pressable>
    );
  };

  let postResults;
  if (postTerm.replace(/^[#@]+/, '').length < 2) postResults = <Empty title="Search posts" body="Type a word, a #topic like #prayer, or a member’s name." />;
  else if (posts.loading && !posts.items.length) postResults = <ActivityIndicator style={{ marginTop: 28 }} color={d.plum} />;
  else if (posts.error) postResults = <Empty title="Couldn’t search" body={posts.error} />;
  else if (!posts.items.length) postResults = <Empty title="No posts found" body={`No posts match “${postTerm}” yet.`} />;
  else postResults = posts.items.map(postRow);

  return (
    <DScreen back onBack={() => nav.pop()} title="Search Socials" subtitle={mode === 'people' ? 'Find members by username' : 'Find posts and topics'}>
      <View style={s.modes} accessibilityRole="tablist">
        {[{ id: 'people', label: 'People' }, { id: 'posts', label: 'Posts' }].map((m) => (
          <Pressable key={m.id} onPress={() => setMode(m.id)} accessibilityRole="tab" accessibilityState={{ selected: mode === m.id }} style={[s.mode, mode === m.id && s.modeOn]}>
            <Text style={[s.modeText, mode === m.id && s.modeTextOn]}>{m.label}</Text>
          </Pressable>
        ))}
      </View>
      <DInput placeholder={mode === 'people' ? '@username' : 'Words, #topic or a name'} autoCapitalize="none" autoCorrect={false} value={text} onChangeText={setText} returnKeyType="search" accessibilityLabel={mode === 'people' ? 'Username' : 'Search posts'} />
      {mode === 'people' ? preview : null}
      <View style={{ marginTop: 12 }}>{mode === 'people' ? results : postResults}</View>
    </DScreen>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: df.sansSemi, fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase', color: d.muted, marginTop: 10, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 4, borderRadius: 14 },
  rowOn: { backgroundColor: d.lavender },
  name: { fontFamily: df.sansSemi, fontSize: 15, color: d.ink },
  handle: { fontFamily: df.sans, fontSize: 13, color: d.muted, marginTop: 2 },
  meta: { fontFamily: df.sans, fontSize: 12, color: d.muted, marginTop: 2 },
  previewHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  previewName: { fontFamily: df.display, fontSize: 19, color: d.ink },
  bio: { fontFamily: df.sans, fontSize: 14, color: d.ink, marginTop: 12, lineHeight: 20 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  modes: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  mode: { flex: 1, height: 38, borderRadius: 19, borderWidth: 1, borderColor: d.line, alignItems: 'center', justifyContent: 'center', backgroundColor: d.paper },
  modeOn: { backgroundColor: d.plum, borderColor: d.plum },
  modeText: { fontFamily: df.sansSemi, fontSize: 14, color: d.ink },
  modeTextOn: { color: '#FFFFFF' },
  post: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: d.line, gap: 8 },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  postText: { fontFamily: df.sans, fontSize: 14, lineHeight: 20, color: d.ink },
  postImg: { width: '100%', height: 180, borderRadius: 14, backgroundColor: d.line },
});
