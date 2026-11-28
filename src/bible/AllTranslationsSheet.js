// ALL translations (round 5, client item 4): every translation in src/bible/catalog.js, searchable and grouped by
// language. Opened from the ALL chip on the Bible home. Picking one stores it as the reading translation.
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Icon } from '../components/Icons';
import { TRANSLATIONS, LANGUAGE_COUNT } from './catalog';
import { filterTranslations, groupByLanguage } from './allGroups';
import { d, df, Tap } from '../design/sanctuary';

export default function AllTranslationsSheet({ active, onPick, onClose }) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => groupByLanguage(filterTranslations(TRANSLATIONS, q)), [q]);
  const shown = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <View style={s.wrap}>
      <View style={s.head}>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>All translations</Text>
          <Text style={s.sub}>{`${TRANSLATIONS.length} translations · ${LANGUAGE_COUNT} languages`}</Text>
        </View>
        <Tap onPress={onClose} style={s.close} accessibilityRole="button" accessibilityLabel="Close all translations">
          <Icon name="x" size={16} color={d.ink} />
        </Tap>
      </View>

      <View style={s.searchBox}>
        <Icon name="search" size={16} color={d.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search by name, language or code"
          placeholderTextColor="#AA9A8C"
          style={s.input}
          autoCorrect={false}
          accessibilityLabel="Search translations"
        />
      </View>
      <Text style={s.count}>{q.trim() ? `${shown} match${shown === 1 ? '' : 'es'}` : 'Tap a translation to read in it'}</Text>

      <ScrollView contentContainerStyle={s.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {groups.map((g) => (
          <View key={g.lang} style={s.group}>
            <Text style={s.groupHead}>{`${g.lang}  ·  ${g.region}`}</Text>
            {g.items.map((t) => {
              const on = t.id === active;
              return (
                <Tap key={t.id} onPress={() => onPick(t.id)} style={[s.row, on && s.rowOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Read in ${t.name}, ${t.lang}`} testID={`all-translation-${t.id}`}>
                  <View style={[s.code, on && s.codeOn]}>
                    <Text style={[s.codeText, on && s.codeTextOn]} numberOfLines={1}>{t.id}</Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={s.name} numberOfLines={2}>{t.name}</Text>
                    <Text style={s.meta} numberOfLines={1}>{`${t.year ? `${t.year} · ` : ''}${t.licence}${t.badge ? ` · ${t.badge}` : ''}`}</Text>
                  </View>
                  {on ? <Text style={s.reading}>Reading</Text> : null}
                </Tap>
              );
            })}
          </View>
        ))}
        {!groups.length ? <Text style={s.empty}>{`No translation matches “${q.trim()}”.`}</Text> : null}
        <Text style={s.foot}>Other translations are added as their licences are confirmed. Licence and attribution are shown for each one, and under every chapter you read.</Text>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: d.paper, paddingHorizontal: 18, paddingTop: 16 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { fontFamily: df.display, fontSize: 24, color: d.ink },
  sub: { fontFamily: df.sans, fontSize: 12, color: d.muted, marginTop: 2 },
  close: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: d.line, alignItems: 'center', justifyContent: 'center' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 46, borderRadius: 14, borderWidth: 1, borderColor: d.line, paddingHorizontal: 14, marginTop: 14 },
  input: { flex: 1, fontFamily: df.sans, fontSize: 14, color: d.ink, paddingVertical: 0, outlineStyle: 'none' },
  count: { fontFamily: df.sans, fontSize: 11, color: d.muted, marginTop: 8, marginBottom: 4 },
  list: { paddingBottom: 40 },
  group: { marginTop: 14 },
  groupHead: { fontFamily: df.sansBold, fontSize: 10, letterSpacing: 1.4, textTransform: 'uppercase', color: d.plum, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 14, marginBottom: 2 },
  rowOn: { backgroundColor: `${d.plum}14` },
  code: { minWidth: 52, height: 36, borderRadius: 10, backgroundColor: d.lavender, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  codeOn: { backgroundColor: d.plum },
  codeText: { fontFamily: df.sansHeavy, fontSize: 11, color: d.plum },
  codeTextOn: { color: '#FFFFFF' },
  name: { fontFamily: df.displayBold, fontSize: 15, color: d.ink },
  meta: { fontFamily: df.sans, fontSize: 11, color: d.muted, marginTop: 2 },
  reading: { fontFamily: df.sansBold, fontSize: 11, color: d.plum },
  empty: { fontFamily: df.sans, textAlign: 'center', color: d.muted, marginTop: 30 },
  foot: { fontFamily: df.sans, fontSize: 11, color: d.muted, textAlign: 'center', marginTop: 24, lineHeight: 16 },
});
