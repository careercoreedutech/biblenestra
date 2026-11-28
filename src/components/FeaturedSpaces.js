// ROUND 5 (client item 5): "Improve thumbnails and feature presentation" for Companion and other spaces.
// A sideways row of large, image-led cards placed above Discover's "All spaces" list. The list itself is unchanged.
import React from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icons';
import { useNav } from '../navigation';
import { Grad, Tap, d, df, images, fillImage } from '../design/sanctuary';

const SPACES = [
  { label: 'Scripture Companion', desc: 'Personal scripture, context & prayer', to: 'Companion', image: images.companion, icon: 'sparkles', tag: 'For you' },
  { label: 'Contests', desc: 'Quizzes, creative entries & prizes', to: 'Contests', g: ['#F2C25B', '#C77A1C', '#7A3E0E'], icon: 'trophy', tag: 'Win prizes' },
  { label: 'Churches & Believers', desc: 'Communities, people & wishes', to: 'Communities', image: images.fellowship, icon: 'users', tag: 'Community' },
  { label: 'Audio & Books', desc: 'Sermons, audiobooks & PDFs', to: 'MediaLibrary', image: images.scriptureStudy, icon: 'headphones', tag: 'Listen & read' },
  { label: 'Pastoral Care', desc: 'Confidential guidance', to: 'Care', image: images.chapel, icon: 'heart', tag: 'Talk to someone' },
  { label: 'Fund Me', desc: 'Verified giving & fundraising', to: 'FundMe', g: ['#FF9A53', '#ED5C12', '#9A3412'], icon: 'gift', tag: 'Give' },
];

function SpaceCard({ s, onPress }) {
  return (
    <Tap onPress={onPress} style={st.card} accessibilityRole="button" accessibilityLabel={s.label}>
      {s.image ? (
        <Image source={s.image} style={fillImage} resizeMode="cover" />
      ) : (
        <Grad colors={s.g} style={StyleSheet.absoluteFill}>
          <View style={st.ringA} />
          <View style={st.ringB} />
          <View style={st.bigIcon}><Icon name={s.icon} size={64} color="rgba(255,255,255,0.9)" strokeWidth={1.5} /></View>
        </Grad>
      )}
      {/* dark fade at the bottom so the title stays readable on any photo */}
      <Grad colors={['rgba(0,0,0,0)', 'rgba(20,12,6,0.55)', 'rgba(20,12,6,0.92)']} locations={[0.25, 0.6, 1]} style={StyleSheet.absoluteFill} />
      <View style={st.top}>
        <View style={st.iconChip}><Icon name={s.icon} size={15} color="#FFFFFF" /></View>
        <View style={st.tag}><Text style={st.tagText} numberOfLines={1}>{s.tag}</Text></View>
      </View>
      <View style={st.bottom}>
        <Text style={st.title} numberOfLines={2}>{s.label}</Text>
        <Text style={st.desc} numberOfLines={2}>{s.desc}</Text>
        <View style={st.cta}><Text style={st.ctaText}>Explore</Text><Icon name="arrow-right" size={12} color="#FFFFFF" /></View>
      </View>
    </Tap>
  );
}

export default function FeaturedSpaces({ style }) {
  const nav = useNav();
  return (
    <View style={style}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={st.scroll} contentContainerStyle={st.row} decelerationRate="fast" snapToInterval={CARD_W + 12} snapToAlignment="start">
        {SPACES.map((s) => <SpaceCard key={s.label} s={s} onPress={() => nav.push(s.to)} />)}
      </ScrollView>
    </View>
  );
}

const CARD_W = 172;
const st = StyleSheet.create({
  scroll: { marginHorizontal: -18, flexGrow: 0 },
  row: { paddingHorizontal: 18, gap: 12, paddingBottom: 6 },
  card: {
    width: CARD_W, height: 228, borderRadius: 24, overflow: 'hidden', backgroundColor: d.paper,
    shadowColor: '#3B2417', shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 10 }, elevation: 6,
  },
  ringA: { position: 'absolute', width: 190, height: 190, borderRadius: 95, borderWidth: 26, borderColor: 'rgba(255,255,255,0.10)', top: -70, right: -80 },
  ringB: { position: 'absolute', width: 90, height: 90, borderRadius: 45, backgroundColor: 'rgba(255,255,255,0.10)', top: 70, left: -30 },
  bigIcon: { position: 'absolute', top: 44, right: 22, opacity: 0.9 },
  top: { position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  iconChip: { width: 30, height: 30, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.22)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', alignItems: 'center', justifyContent: 'center' },
  tag: { flexShrink: 1, paddingHorizontal: 9, height: 22, borderRadius: 11, backgroundColor: 'rgba(255,107,26,0.92)', justifyContent: 'center' },
  tagText: { fontFamily: df.sansHeavy, fontSize: 9, letterSpacing: 0.6, color: '#FFFFFF', textTransform: 'uppercase' },
  bottom: { position: 'absolute', left: 14, right: 14, bottom: 14 },
  title: { fontFamily: df.displayBold, fontSize: 19, lineHeight: 22, color: '#FFFFFF' },
  desc: { fontFamily: df.sans, fontSize: 11, lineHeight: 15, color: 'rgba(255,255,255,0.82)', marginTop: 4 },
  cta: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 11, height: 26, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  ctaText: { fontFamily: df.sansBold, fontSize: 11, color: '#FFFFFF' },
});
