/** Gameplay guide and searchable fan examples. */
import { BookOpen, ChevronLeft, Search, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { Choices } from '../components/Choices';
import { Felt } from '../components/Felt';
import { Melds } from '../components/TableParts';
import { Tile } from '../components/Tile';
import { PATTERN_NAMES, T, tr } from '../strings';
import { parseExample, PATTERNS, RULES } from './content';

export function RulesScreen({ onClose }: { onClose(): void }) {
  const [patterns, setPatterns] = useState(false);
  const [query, setQuery] = useState('');
  const list = useRef<ScrollView>(null);
  const search = query.trim().toLowerCase();
  const matches = (...parts: string[]) => parts.some((part) => part.toLowerCase().includes(search));
  const rules = search ? RULES.filter((r) => matches(tr(r.title), tr(r.body))) : patterns ? [] : RULES;
  const examples = search ? PATTERNS.filter((p) => matches(PATTERN_NAMES[p.pattern], tr(p.about), tr(p.fan))) : patterns ? PATTERNS : [];
  const top = () => list.current?.scrollTo({ y: 0, animated: false });
  const update = (v: string) => {
    setQuery(v);
    top();
  };

  const { width, height } = useWindowDimensions();
  const compact = height < 430 && width >= 480;
  const searchBar = (
    <View style={styles.search}>
      <Search size={18} color="#315646" />
      <TextInput style={styles.input} value={query} onChangeText={update} placeholder={T.findRule}
        accessibilityLabel={T.findRule} placeholderTextColor="#50685e" autoCorrect={false} returnKeyType="search" />
      {!!query && (
        <Pressable accessibilityRole="button" accessibilityLabel={T.clearSearch} onPress={() => update('')} style={styles.clear}>
          <X size={18} color="#315646" />
        </Pressable>
      )}
    </View>
  );
  return (
    <Felt style={styles.root}>
      <View style={styles.header}>
        <Btn icon={ChevronLeft} iconOnly label={T.record.back} onPress={onClose} />
        <Text style={styles.title}>{T.rulesPage.pageTitle}</Text>
        {compact && <View style={styles.inlineSearch}>{searchBar}</View>}
      </View>
      {!compact && searchBar}
      {!search && (
        <Choices<boolean> options={[false, true]} value={patterns}
          label={(v) => v ? T.patternTab : T.guideTab} onChange={(v) => { setPatterns(v); top(); }} />
      )}
      <ScrollView ref={list} keyboardDismissMode="on-drag" contentContainerStyle={styles.body}>
        {!rules.length && !examples.length && <Text style={styles.empty}>{T.noRule}</Text>}
        {!!rules.length && (
          <View style={styles.heading}>
            <BookOpen size={17} color="#ffe082" />
            <Text style={styles.section}>{T.rulesPage.rulesTitle}</Text>
          </View>
        )}
        {rules.map((r) => (
          <View key={r.title.zh} style={styles.card}>
            <Text style={styles.name}>{tr(r.title)}</Text>
            <Text style={styles.description}>{tr(r.body)}</Text>
          </View>
        ))}
        {!!examples.length && <Text style={styles.section}>{T.rulesPage.patternsTitle}</Text>}
        <View style={styles.patterns}>
          {examples.map((p) => {
            const example = p.example ? parseExample(p.example) : null;
            return (
              <View key={p.pattern} style={[styles.card, styles.pattern]}>
                <View style={styles.heading}>
                  <Text style={styles.name}>{PATTERN_NAMES[p.pattern]}</Text>
                  <Text style={styles.fan}>{tr(p.fan)}</Text>
                </View>
                <Text style={styles.description}>{tr(p.about)}</Text>
                {example && (
                  <View style={styles.tiles}>
                    <Melds melds={example.melds} tileWidth={17} />
                    {example.hand.map((t, i) => <Tile key={i} tile={t} width={17} />)}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </Felt>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, color: '#fff8e1', fontSize: 20, fontWeight: '900' },
  inlineSearch: { flex: 1.3 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fdfaf2', paddingLeft: 12, borderRadius: 12 },
  input: { flex: 1, minHeight: 42, fontSize: 15, color: '#143f32' },
  clear: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 9, paddingBottom: 24, maxWidth: 980, width: '100%', alignSelf: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  section: { color: '#ffe082', fontSize: 15, fontWeight: '800', paddingVertical: 4 },
  patterns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pattern: { flexGrow: 1, flexBasis: 292, flexShrink: 1 },
  card: { backgroundColor: '#123e32', borderRadius: 14, padding: 12, gap: 6 },
  name: { flexGrow: 1, flexShrink: 1, color: '#fffaf0', fontSize: 16, fontWeight: '900' },
  fan: { color: '#573c0b', backgroundColor: '#ffe082', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, overflow: 'hidden', fontSize: 12, fontWeight: '800' },
  description: { color: '#e0f1e6', fontSize: 14, lineHeight: 21 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 1, marginTop: 2 },
  empty: { color: '#fff8e1', padding: 20, textAlign: 'center' },
});
