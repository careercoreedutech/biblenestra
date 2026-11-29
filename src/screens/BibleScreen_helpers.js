import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useToast } from '../components/Toast';
import { PressScale, FadeInUp, ScaleIn, Shimmer } from '../components/Motion';
import { Icon } from '../components/Icons';
import { d, df, gradients, Grad, Tap, SectionTitle, IconButton } from '../design/sanctuary';
import { KitScreen } from '../design/bible/parts';
import { Screen, Section, Row, Pill, Pills, Button, Input, Tag, Badge, Notice, Empty, Divider, NightGlow } from '../components/ui';
import { colors, fonts, radius, shadow } from '../theme';
import { useStore } from '../store';
import { useNav } from '../navigation';
import * as BibleData from '../data/bible';
import { COMMENTARIES, commentariesFor, loadCommentary, loadTaggedChapter, useAsync } from '../bible/study';
import { useEffect } from 'react';
import {
  BOOKS,
  TRANSLATIONS,
  CHAPTER_TITLES,
  getChapter,
  refLabel,
  searchBible,
  bookName,
} from '../data/bible';

// These datasets aren't exported by data/bible.js yet — fall back to empty so the screen still renders.
const COMMENTARY = BibleData.COMMENTARY || {};
const CROSS_REFS = BibleData.CROSS_REFS || {};
const { CONCORDANCE = [], WORD_KEYS = {}, parseRef } = BibleData;

// Words in a verse that have a lexicon entry (Hebrew for OT, Greek for NT)
function wordStudyFor(verseText, testament) {
  const words = (verseText || '').toLowerCase().match(/[a-z]+/g) || [];
  return CONCORDANCE.filter((c) => {
    if (testament === 'OT' ? c.lang !== 'Hebrew' : c.lang !== 'Greek') return false;
    const keys = WORD_KEYS[c.translit] || [];
    return keys.some((k) => words.includes(k));
  });
}

// ---------- Study panel: commentary, cross-refs, word study ----------
export function StudyScreen({ params: given }) {
  // Opened without a passage (a shortcut or deep link): use where the reader last was instead of asking the server
  // for an undefined chapter
  const last0 = useStore().state.lastPosition || {};
  const params = { ...(given || {}), bookId: (given && given.bookId) || last0.bookId || 'JHN', chapter: (given && given.chapter) || last0.chapter || 1 };
  const nav = useNav();
  const { state, dispatch } = useStore();
  const [tab, setTab] = useState(params.tab || 'Commentary');
  const key = `${params.bookId}:${params.chapter}`;
  const verses = getChapter(state.translation, params.bookId, params.chapter) || [];
  const verse = params.verse ? verses[params.verse - 1] : null;
  const book = BOOKS.find((b) => b.id === params.bookId);
  const studyText = verse || verses.join(' ');
  const lexicon = wordStudyFor(studyText, book ? book.testament : 'NT');
  const toast = useToast();
  const [showIntro, setShowIntro] = useState(false);

  return (
    <KitScreen title="Scripture Study" subtitle={refLabel(params.bookId, params.chapter, params.verse)}>
      {verse ? (
        <FadeInUp style={styles.verseQuoteBox}><NightGlow />
          <Text style={styles.quoteMark}>“</Text>
          <Text style={styles.studyVerse}>{verse}</Text>
          <Text style={styles.studyRef}>{refLabel(params.bookId, params.chapter, params.verse)} · {state.translation}</Text>
        </FadeInUp>
      ) : null}

      <Pills
        items={['Commentary', 'Cross-references', 'Word study', 'Context']}
        value={tab}
        onChange={setTab}
        style={{ marginTop: 12 }}
      />

      {/* Keyed on the tab so switching tabs cross-fades the panel in. */}
      <FadeInUp key={tab} distance={8} duration={300}>
      {tab === 'Commentary' ? <CommentaryPanel bookId={params.bookId} chapter={params.chapter} verse={params.verse} testament={book ? book.testament : 'NT'} /> : null}

      {tab === 'Cross-references' ? (
        (CROSS_REFS[key] || []).length ? (
          (CROSS_REFS[key] || []).map((x, i) => (
            <Row
              key={i}
              title={(() => { const r = parseRef(x.ref); return r ? refLabel(r.bookId, r.chapter, r.verse) : x.ref; })()}
              subtitle={x.why}
              right="›"
              onPress={() => { const r = parseRef(x.ref); if (r) nav.push('Bible', r); }}
            />
          ))
        ) : (
          <Empty title="No cross-references yet" body="Linked passages will appear here when the study data is connected." />
        )
      ) : null}

      {tab === 'Word study' ? <WordStudyPanel bookId={params.bookId} chapter={params.chapter} verse={params.verse || 1} lexicon={lexicon} /> : null}

      {tab === 'Context' ? (
        <View>
          <Row title="Book introduction" subtitle={book ? `${book.longTitle || book.name}` : bookName(params.bookId)} right={showIntro ? '' : '›'} onPress={() => setShowIntro(!showIntro)} />
          {showIntro && book ? (
            <FadeInUp distance={8} duration={280} style={[styles.commCard, { marginTop: 0, marginBottom: 8 }]}>
              <Text style={styles.wordMeta}>{book.testament === 'OT' ? 'Old Testament' : 'New Testament'} · {book.chapters} chapters</Text>
              <Text style={styles.commText}>{book.longTitle || book.name}. You are reading chapter {params.chapter} of {book.chapters}.</Text>
              <Button small kind="ghost" label={`Read ${book.name} 1`} style={{ alignSelf: 'flex-start', marginTop: 12 }} onPress={() => nav.push('Bible', { bookId: book.id, chapter: 1 })} />
            </FadeInUp>
          ) : null}
          <Row title="Historical background" subtitle="Ask about people, places and customs in this passage" right="›" onPress={() => nav.push('BibleChat', { context: params })} />
          <Row title="Factbook" subtitle="Identified people, events, and concepts" right="›" onPress={() => nav.push('Factbook', { bookId: params.bookId, chapter: params.chapter })} />
        </View>
      ) : null}
      </FadeInUp>

      <Button label="Ask AI Bible Intelligence" onPress={() => nav.push('BibleChat', { context: params })} style={{ marginTop: 24 }} />
    </KitScreen>
  );
}

// ---------- Commentary (public-domain commentaries, read in-app) ----------
let lastCommentary = null;
function CommentaryPanel({ bookId, chapter, verse, testament }) {
  const { dispatch } = useStore();
  const toast = useToast();
  // COMMENTARIES (client #9): only sources with notes on this book; remembers the last source chosen this session.
  const list = commentariesFor(bookId).filter((c) => !c.otOnly || testament === 'OT');
  const [cid, setCid] = useState(list.some((c) => c.id === lastCommentary) ? lastCommentary : list[0].id);
  const [open, setOpen] = useState({});
  const info = list.find((c) => c.id === cid) || list[0];
  const res = useAsync(() => loadCommentary(info.id, bookId, chapter), [info.id, bookId, chapter]);
  useEffect(() => {
    lastCommentary = info.id;
    // warm the neighbouring sources so switching feels instant (device + server cache)
    const i = list.indexOf(info);
    [list[i + 1], list[i - 1]].filter(Boolean).forEach((c) => loadCommentary(c.id, bookId, chapter).catch(() => {}));
  }, [info.id, bookId, chapter]);
  const entries = res.data || [];
  // The note that covers the chosen verse is the last one that starts at or before it.
  const focus = verse ? entries.filter((e) => e.verse && e.verse <= verse).pop() : null;
  const rest = entries.filter((e) => e !== focus);

  const save = (e) => {
    dispatch({ type: 'saveAnswer', a: { question: `${info.name} on ${refLabel(bookId, chapter, e.verse || undefined)}`, blocks: [{ type: 'Commentary', source: info.name, text: e.text }] } });
    toast.show('Saved to your library', { icon: 'bookmark', haptic: 'success' });
  };

  const rangeOf = (e) => {
    if (!e.verse) return 'Introduction';
    const next = entries.find((x) => x.verse && x.verse > e.verse);
    const end = next ? next.verse - 1 : null;
    return end && end > e.verse ? `Verses ${e.verse}–${end}` : end === e.verse ? `Verse ${e.verse}` : `Verse ${e.verse}${next ? '' : ' onward'}`;
  };
  const Card = ({ e, i, highlight }) => {
    const k = `${e.verse}-${i}`;
    const expanded = highlight || open[k];
    return (
      <FadeInUp index={Math.min(i, 6)} distance={8} style={[styles.commCard, highlight && { borderColor: colors.gold, borderWidth: 1.5 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={styles.commVerse}>{rangeOf(e)}{highlight && e.verse !== verse ? ` · includes verse ${verse}` : ''}</Text>
          <Pressable onPress={() => save(e)} hitSlop={10}><Icon name="bookmark" size={16} color={colors.muted} /></Pressable>
        </View>
        <Text style={styles.commText} numberOfLines={expanded ? undefined : 5}>{e.text}</Text>
        {!highlight && e.text.length > 280 ? (
          <Pressable onPress={() => setOpen((o) => ({ ...o, [k]: !o[k] }))} hitSlop={8}>
            <Text style={styles.commMore}>{expanded ? 'Show less' : 'Read more'}</Text>
          </Pressable>
        ) : null}
      </FadeInUp>
    );
  };

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginTop: 14 }} contentContainerStyle={{ gap: 8 }}>
        {list.map((c) => (
          <PressScale key={c.id} onPress={() => setCid(c.id)} scaleTo={0.95} style={[styles.commPill, cid === c.id && styles.commPillOn]}>
            <Text style={[styles.commPillText, cid === c.id && { color: '#FFFFFF' }]}>{c.short}</Text>
          </PressScale>
        ))}
      </ScrollView>
      <Text style={styles.commAbout}>{info.name}{info.author && info.author !== info.name ? ` · by ${info.author}` : ''} · {info.about}</Text>
      {res.loading ? [0, 1, 2].map((i) => <Shimmer key={i} style={{ height: 96, borderRadius: 16, marginTop: 12 }} />) : null}
      {res.error ? <Empty title="You're offline" body="Commentaries download the first time you open them, then stay on your phone for offline study." /> : null}
      {!res.loading && !res.error && !entries.length ? <Empty title={`${info.short} has no notes on this chapter`} body="Try another commentator above." /> : null}
      {focus ? <Card e={focus} i={0} highlight /> : null}
      {focus && rest.length ? <Text style={styles.commRestHead}>The rest of chapter {chapter}</Text> : null}
      {rest.map((e, i) => <Card key={`${e.verse}-${i}`} e={e} i={i + 1} />)}
      {entries.length ? <Text style={styles.commSrc}>{info.name}{info.author && info.author !== info.name ? ` (${info.author})` : ''} · {info.licence}</Text> : null}
    </View>
  );
}

// ---------- Word study: the verse word by word with Strong's numbers ----------
function WordStudyPanel({ bookId, chapter, verse, lexicon }) {
  const nav = useNav();
  const res = useAsync(() => loadTaggedChapter(bookId, chapter), [bookId, chapter]);
  const words = res.data ? res.data[verse - 1] || [] : [];
  const testament = (BOOKS.find((b) => b.id === bookId) || {}).testament;
  return (
    <View style={{ marginTop: 12 }}>
      <Notice tint={colors.teal} text={`Tap any word to open its ${testament === 'OT' ? 'Hebrew' : 'Greek'} meaning in the lexicon. ${refLabel(bookId, chapter, verse)} · KJV.`} />
      {res.loading ? <Shimmer style={{ height: 90, borderRadius: 16, marginTop: 12 }} /> : null}
      {res.error ? <Empty title="You're offline" body="The word-by-word view downloads once, then works offline." /> : null}
      <View style={styles.wsWrap}>
        {words.map((w, i) => (w.s ? (
          <PressScale key={i} onPress={() => nav.push('Concordance', { bookId, chapter, verse, strong: w.s, word: w.w })} scaleTo={0.92} style={styles.wsChip}>
            <Text style={styles.wsWord}>{w.w}</Text>
            <Text style={styles.wsNum}>{w.s}</Text>
          </PressScale>
        ) : <Text key={i} style={styles.wsPlain}>{w.w}</Text>))}
      </View>
      {lexicon.length ? <Text style={styles.commRestHead}>Key words explained</Text> : null}
      {lexicon.map((d, i) => (
        <FadeInUp key={d.strong} index={i} distance={8}>
          <PressScale onPress={() => nav.push('Concordance', { strong: d.strong, bookId, chapter, verse })} scaleTo={0.985} style={styles.commCard}>
            <Text style={styles.wordHead}>{d.lemma}</Text>
            <Text style={styles.wordMeta}>{d.translit} · {d.lang} · {d.strong} · {d.part}</Text>
            <Text style={[styles.commText, { marginTop: 8 }]}>{d.definition}</Text>
          </PressScale>
        </FadeInUp>
      ))}
    </View>
  );
}

// ---------- Factbook ----------
export function FactbookScreen({ params }) {
  const nav = useNav();
  const entries = {
    'MAT:1': [
      { type: 'Person', name: 'Abraham', text: 'Patriarch to whom the promise of blessing for all nations was made (Genesis 12, 22).' },
      { type: 'Person', name: 'Tamar', text: 'Daughter-in-law of Judah; mother of Perez (Genesis 38).' },
      { type: 'Person', name: 'Rahab', text: 'Woman of Jericho who hid the Israelite spies (Joshua 2).' },
      { type: 'Event', name: 'Babylonian exile', text: 'Deportation of Judah to Babylon, 597–586 BC.' },
      { type: 'Concept', name: 'Emmanuel', text: '"God with us", from Isaiah 7:14.' },
    ],
    'JHN:3': [
      { type: 'Person', name: 'Nicodemus', text: 'Pharisee and member of the Sanhedrin; later helps bury Jesus (John 19).' },
      { type: 'Event', name: 'Bronze serpent', text: 'Numbers 21: Moses lifts up a serpent so the people may live.' },
    ],
    'PSA:23': [
      { type: 'Person', name: 'David', text: 'Shepherd, king of Israel, psalmist.' },
      { type: 'Concept', name: 'Shepherd', text: 'Common ancient Near Eastern image for a caring protector and ruler.' },
    ],
  };
  const list = entries[`${params.bookId}:${params.chapter}`] || [];
  return (
    <KitScreen title="Factbook" subtitle={refLabel(params.bookId, params.chapter)}>
      <Notice tint={colors.teal} text="Distinguishes biblical facts, historical archeology, and licensed theological notes." />
      {list.map((e, i) => (
        <FadeInUp key={e.name} index={i} distance={10}>
        <Row
          title={e.name}
          subtitle={e.text}
          left={<Text style={{ fontSize: 10, color: colors.gold, fontWeight: '800', letterSpacing: 0.8 }}>{e.type.slice(0, 3).toUpperCase()}</Text>}
          right="›"
          onPress={() => nav.push('BibleChat', { context: { bookId: params.bookId, chapter: params.chapter }, seed: `Who or what is ${e.name}?`, send: true })}
        />
        </FadeInUp>
      ))}
      {!list.length ? <Empty title="No Factbook pages for this chapter yet" /> : null}
    </KitScreen>
  );
}

// ---------- Search / concordance ----------
// Search moved to ./BibleSearchScreen (full results, no cap). Re-exported here for compatibility.
export { default as SearchScreen } from './BibleSearchScreen';

// ---------- Library ----------
export function LibraryScreen() {
  const nav = useNav();
  const { state, dispatch, sync } = useStore();
  const [tab, setTab] = useState('Continue');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [openAnswer, setOpenAnswer] = useState(null);
  const toast = useToast();

  const exportArchive = async () => {
    const lines = [
      'BibleNestra — study archive',
      '',
      'NOTES',
      ...state.notes.map((n) => `• ${refLabel(n.bookId, n.chapter, n.verse)}: ${n.text}`),
      '',
      'HIGHLIGHTS',
      ...state.highlights.map((h) => `• ${refLabel(h.bookId, h.chapter, h.verse)}`),
      '',
      'BOOKMARKS',
      ...state.bookmarks.map((b) => `• ${refLabel(b.bookId, b.chapter, b.verse)} (${b.folder})`),
    ];
    try { await Share.share({ message: lines.join('\n'), title: 'BibleNestra study archive' }); }
    catch (e) { toast.show('Sharing isn’t available here', { tone: 'error' }); }
  };

  return (
    <KitScreen title="Your library" subtitle="Everything worth keeping" action={<IconButton icon="search" label="Search" onPress={() => nav.push('Search', {})} />}>
      {/* .library-grid: counters from real data; a card opens its shelf below */}
      <View style={styles.libGrid}>
        {[
          { icon: 'bookmark', label: 'Saved verses', count: state.bookmarks.length, bg: d.lavender, fg: d.plumDark, tab: 'Bookmarks' },
          { icon: 'edit', label: 'Study notes', count: state.notes.length, bg: d.gold, fg: d.goldDark, tab: 'Notes' },
          { icon: 'mic', label: 'Sermons', count: (state.recordings || []).length, bg: d.rose, fg: d.roseDark, tab: 'Recordings' },
          { icon: 'sparkles', label: 'Saved answers', count: state.savedAnswers.length, bg: d.sage, fg: d.sageDark, tab: 'Saved answers' },
        ].map((c) => (
          <Tap key={c.label} onPress={() => setTab(c.tab)} style={[styles.libCard, { backgroundColor: c.bg }]} accessibilityLabel={`${c.label}, ${c.count}`}>
            <View style={styles.libCardTop}>
              <Icon name={c.icon} size={20} color={c.fg} />
              <Icon name="chevron-right" size={15} color={c.fg} />
            </View>
            <View>
              <Text style={[styles.libLabel, { color: c.fg }]}>{c.label}</Text>
              <Text style={[styles.libCount, { color: c.fg }]}>{String(c.count).padStart(2, '0')}</Text>
            </View>
          </Tap>
        ))}
      </View>
      <Text style={styles.libSync}>{sync.status === 'saved' ? 'Saved on this device' : sync.status === 'syncing' ? 'Saving…' : 'Couldn’t save — retrying'}</Text>

      {/* Recent sermons: the real recordings from Sermon Studio */}
      <SectionTitle eyebrow="Continue listening" title="Recent sermons" link="See all" onLink={() => nav.push('SermonStudio')} />
      {(state.recordings || []).length ? (state.recordings || []).slice(0, 2).map((r) => (
        <Tap key={r.id} onPress={() => nav.push('SermonStudio')} style={styles.sermonRow} accessibilityLabel={`Open ${r.title}`}>
          <View style={styles.sermonPlay}><Icon name="play" size={14} color="#FFFFFF" fill="solid" /></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.sermonKicker} numberOfLines={1}>{String(r.privacy || 'Sermon').toUpperCase()}</Text>
            <Text style={styles.sermonTitle} numberOfLines={1}>{r.title}</Text>
            <Text style={styles.sermonMeta} numberOfLines={1}>{r.duration} · {r.status}</Text>
          </View>
        </Tap>
      )) : <Text style={styles.libEmpty}>No sermons recorded yet.</Text>}

      {/* Your shelf: saved answers laid out as book spines */}
      <SectionTitle eyebrow="Books & studies" title="Your shelf" />
      {state.savedAnswers.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelf}>
          {state.savedAnswers.slice(0, 8).map((a, i) => (
            <Tap key={a.id} onPress={() => { setTab('Saved answers'); setOpenAnswer(a.id); }} style={styles.spine} accessibilityLabel={a.question}>
              <Grad colors={[gradients.orange, gradients.ink, gradients.gold][i % 3]} style={styles.spineFill}>
                <Text style={styles.spineTitle} numberOfLines={4}>{a.question}</Text>
                <Text style={styles.spineSmall} numberOfLines={1}>{String((a.blocks && a.blocks[0] && a.blocks[0].type) || 'Saved').toUpperCase()}</Text>
              </Grad>
            </Tap>
          ))}
        </ScrollView>
      ) : <Text style={styles.libEmpty}>Save an answer from Bible Chat or a word study and it will sit on your shelf.</Text>}

      {/* .upload-card: real route, Sermon Studio */}
      <Tap onPress={() => nav.push('SermonStudio')} style={styles.uploadCard} accessibilityLabel="Record a sermon or teaching">
        <View style={styles.uploadPlus}><Icon name="plus" size={16} color={d.plum} /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.uploadTitle}>Record a sermon or teaching</Text>
          <Text style={styles.uploadSub}>Sermon Studio · saved to your library</Text>
        </View>
        <Icon name="chevron-right" size={15} color={d.muted} />
      </Tap>

      <SectionTitle eyebrow="Everything saved" title="Browse your library" />
      <Pills
        items={['Continue', 'Notes', 'Highlights', 'Bookmarks', 'Saved answers', 'Recordings']}
        value={tab}
        onChange={setTab}
      />
      {/* Keyed on the tab so each shelf cross-fades in. */}
      <FadeInUp key={tab} distance={8} duration={300}>
      {tab === 'Continue' ? (
        <View style={{ marginTop: 8 }}>
          {state.recent.map((r) => (
            <Row
              key={r.bookId + r.chapter}
              title={CHAPTER_TITLES[`${r.bookId}:${r.chapter}`] || refLabel(r.bookId, r.chapter)}
              subtitle={refLabel(r.bookId, r.chapter)}
              right="›"
              onPress={() => nav.push('Bible', r)}
            />
          ))}
          {state.plans.map((p) => (
            <Row
              key={p.id}
              title={p.name}
              subtitle={`Day ${p.done} of ${p.days}`}
              right="›"
              onPress={() => nav.push('Plan', { id: p.id })}
            />
          ))}
        </View>
      ) : null}

      {tab === 'Notes' ? (
        state.notes.length ? (
          state.notes.map((n) => (
            editing === n.id ? (
              <ScaleIn key={n.id + ':edit'} from={0.96} style={[styles.commCard, { marginTop: 0, marginBottom: 8 }]}>
                <Text style={styles.wordMeta}>{refLabel(n.bookId, n.chapter, n.verse)}</Text>
                <Input value={draft} onChangeText={setDraft} multiline style={{ marginTop: 10, minHeight: 80 }} autoFocus />
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <Button small label="Save" onPress={() => { if (draft.trim()) { dispatch({ type: 'editNote', id: n.id, text: draft.trim() }); toast.show('Note updated', { icon: 'highlight' }); } setEditing(null); }} />
                  <Button small kind="ghost" label="Cancel" onPress={() => setEditing(null)} />
                </View>
              </ScaleIn>
            ) : (
              <Row
                key={n.id}
                title={refLabel(n.bookId, n.chapter, n.verse)}
                subtitle={n.text}
                right={
                  <View style={{ flexDirection: 'row', gap: 14 }}>
                    <PressScale hitSlop={8} scaleTo={0.88} onPress={() => { setEditing(n.id); setDraft(n.text); }}>
                      <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>Edit</Text>
                    </PressScale>
                    <PressScale hitSlop={8} scaleTo={0.88} onPress={() => { dispatch({ type: 'deleteNote', id: n.id }); toast.show('Note deleted', { icon: 'trash', action: { label: 'Undo', onPress: () => dispatch({ type: 'note', n }) } }); }}>
                      <Text style={{ color: colors.negative, fontSize: 12, fontWeight: '700' }}>Delete</Text>
                    </PressScale>
                  </View>
                }
                onPress={() => nav.push('Bible', n)}
              />
            )
          ))
        ) : (
          <Empty title="No notes yet" body="Tap any verse in the Bible reader and choose Note." action="Open the Bible" onAction={() => nav.push('Bible', state.lastPosition)} />
        )
      ) : null}

      {tab === 'Highlights' ? (
        !state.highlights.length ? (
          <Empty title="No highlights yet" body="Tap a verse in the Bible reader and pick a colour to highlight it." action="Open the Bible" onAction={() => nav.push('Bible', state.lastPosition)} />
        ) : state.highlights.map((h) => (
          <Row
            key={h.id}
            title={refLabel(h.bookId, h.chapter, h.verse)}
            subtitle={`${h.label} · ${h.when}`}
            left={<View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: h.color }} />}
            right="›"
            onPress={() => nav.push('Bible', h)}
          />
        ))
      ) : null}

      {tab === 'Bookmarks' ? (
        !state.bookmarks.length ? (
          <Empty title="No bookmarks yet" body="Bookmark verses from the reader or Scripture Companion to find them here." action="Open the Bible" onAction={() => nav.push('Bible', state.lastPosition)} />
        ) : state.bookmarks.map((b) => (
          <Row
            key={b.id}
            title={refLabel(b.bookId, b.chapter, b.verse)}
            subtitle={`${b.folder} · ${b.when}`}
            right="›"
            onPress={() => nav.push('Bible', b)}
          />
        ))
      ) : null}

      {tab === 'Saved answers' ? (
        state.savedAnswers.length ? (
          state.savedAnswers.map((a) => (
            openAnswer === a.id ? (
              <FadeInUp key={a.id + ':open'} distance={6} duration={280}>
              <Pressable onPress={() => setOpenAnswer(null)} style={[styles.commCard, { marginTop: 0, marginBottom: 8 }]}>
                <Text style={styles.wordMeta}>{a.when}</Text>
                <Text style={[styles.wordHead, { fontSize: 19 }]}>{a.question}</Text>
                {a.blocks.map((b, i) => (
                  <View key={i} style={{ marginTop: 10 }}>
                    <Text style={styles.wordLabel}>{b.type}</Text>
                    <Text style={styles.wordValue}>{b.text || b.ref}</Text>
                  </View>
                ))}
              </Pressable>
              </FadeInUp>
            ) : (
              <Row
                key={a.id}
                title={a.question}
                subtitle={a.blocks.map((b) => b.text || b.ref).join(' ').slice(0, 120)}
                right="›"
                onPress={() => setOpenAnswer(a.id)}
              />
            )
          ))
        ) : (
          <Empty title="No saved answers" body="Save insights directly from Bible Chat or Scripture Companion." />
        )
      ) : null}

      {tab === 'Recordings' ? (
        !(state.recordings || []).length ? (
          <Empty title="No recordings yet" body="Record a sermon or teaching in Sermon Studio." action="Open Sermon Studio" onAction={() => nav.push('SermonStudio')} />
        ) : (state.recordings || []).map((r) => (
          <Row
            key={r.id}
            title={r.title}
            subtitle={`${r.duration} · ${r.status} · ${r.privacy}`}
            right="›"
            onPress={() => nav.push('SermonStudio')}
          />
        ))
      ) : null}
      </FadeInUp>

      <Divider />
      <Row title="Export study archive" subtitle="Share your notes, highlights and bookmarks" left={<Icon name="share" size={18} color={colors.primary} />} onPress={exportArchive} />
    </KitScreen>
  );
}

const styles = StyleSheet.create({
  verseQuoteBox: { overflow: 'hidden',
    backgroundColor: '#3C2518',
    borderRadius: radius.lg,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 18,
    marginTop: 4,
    marginBottom: 6,
    ...shadow.md,
  },
  quoteMark: { fontFamily: fonts.display, fontSize: 44, lineHeight: 44, color: colors.goldLight, marginBottom: -12 },
  studyVerse: { fontFamily: fonts.serifItalic, fontSize: 18, lineHeight: 27, color: colors.nightFg },
  studyRef: { fontSize: 11, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase', color: colors.goldLight, marginTop: 12 },
  commCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 16,
    marginTop: 12,
    ...shadow.sm,
  },
  commText: { fontFamily: fonts.serif, fontSize: 16, lineHeight: 24, color: colors.passage, marginTop: 10 },
  commSrc: { fontSize: 11.5, color: colors.faint, marginTop: 10 },
  commVerse: { fontSize: 11, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', color: colors.gold },
  commMore: { fontSize: 13, fontWeight: '700', color: colors.primary, marginTop: 8 },
  commPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  commPillOn: { backgroundColor: colors.night, borderColor: colors.night },
  commPillText: { fontSize: 13, fontWeight: '700', color: colors.fg },
  commAbout: { fontSize: 12.5, color: colors.muted, marginTop: 10 },
  commRestHead: { fontSize: 11, fontWeight: '700', letterSpacing: 1.1, textTransform: 'uppercase', color: colors.muted, marginTop: 22, marginBottom: 2 },
  wsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12, alignItems: 'center' },
  wsChip: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center' },
  wsWord: { fontFamily: fonts.serif, fontSize: 16, color: colors.fg },
  wsNum: { fontSize: 9.5, fontWeight: '800', color: colors.primary, marginTop: 1 },
  wsPlain: { fontFamily: fonts.serif, fontSize: 16, color: colors.faint },
  wordHead: { fontFamily: fonts.serifBold, fontSize: 26, color: colors.fg },
  wordMeta: { fontSize: 12, fontWeight: '600', color: colors.gold, marginTop: 2 },
  wordGrid: { marginTop: 12, gap: 2 },
  wordLabel: { fontSize: 10.5, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', color: colors.faint, marginTop: 8 },
  wordValue: { fontSize: 14, lineHeight: 20, color: colors.fg },
  contextBox: { marginTop: 14, backgroundColor: colors.primarySoft, borderRadius: radius.sm, padding: 12 },
  contextText: { fontSize: 13, lineHeight: 19, color: colors.primaryInk, fontWeight: '600' },
  libGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 14 },
  libCard: { width: '48.4%', height: 130, borderRadius: 20, padding: 15, justifyContent: 'space-between' },
  libCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  libLabel: { fontFamily: df.sans, fontSize: 10.5 },
  libCount: { fontFamily: df.displayBold, fontSize: 26, lineHeight: 30, marginTop: 2 },
  libSync: { fontFamily: df.sans, fontSize: 10, color: d.muted, marginTop: 8, textAlign: 'center' },
  libEmpty: { fontFamily: df.sans, fontSize: 12, lineHeight: 17, color: d.muted, marginVertical: 6 },
  sermonRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 17, backgroundColor: d.paper, borderWidth: 1, borderColor: d.line, marginBottom: 7 },
  sermonPlay: { width: 42, height: 42, borderRadius: 14, backgroundColor: d.plum, alignItems: 'center', justifyContent: 'center' },
  sermonKicker: { fontFamily: df.sansBold, fontSize: 8, letterSpacing: 1.3, color: d.plum },
  sermonTitle: { fontFamily: df.displayBold, fontSize: 14, color: d.ink, marginTop: 2 },
  sermonMeta: { fontFamily: df.sans, fontSize: 9.5, color: d.muted, marginTop: 2 },
  shelf: { flexDirection: 'row', gap: 10, paddingVertical: 4 },
  spine: { width: 120, height: 150, borderRadius: 8, borderTopRightRadius: 18, borderBottomRightRadius: 18, overflow: 'hidden' },
  spineFill: { flex: 1, padding: 12, justifyContent: 'space-between' },
  spineTitle: { fontFamily: df.displayBold, fontSize: 13, lineHeight: 17, color: '#FFFFFF' },
  spineSmall: { fontFamily: df.sansBold, fontSize: 8, letterSpacing: 1.4, color: '#F5CFB1' },
  uploadCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: d.line, backgroundColor: d.paper, marginTop: 14 },
  uploadPlus: { width: 36, height: 36, borderRadius: 12, backgroundColor: d.lavender, alignItems: 'center', justifyContent: 'center' },
  uploadTitle: { fontFamily: df.sansBold, fontSize: 12, color: d.ink },
  uploadSub: { fontFamily: df.sans, fontSize: 10, color: d.muted, marginTop: 2 },
  suggestLabel: { fontSize: 10.5, fontWeight: '700', letterSpacing: 1.3, textTransform: 'uppercase', color: colors.gold, marginTop: 18, marginBottom: 10 },
});
