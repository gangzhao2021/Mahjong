/** Gameplay guide and searchable fan examples. */
import { colors, size, space, typography, screenInsets } from '../theme';
import { BookOpen, ChevronLeft, Search, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { keyboardDismissMode, useKeyboardHeight } from '../components/useKeyboardHeight';
import { useViewport } from '../components/useViewport';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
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
  const input = useRef<TextInput>(null);
  const keyboard = useKeyboardHeight();
  const { bottom } = useSafeAreaInsets();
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

  const { width, height, large, short } = useViewport();
  const compact = !large && height < 430 && width >= 480;
  const inline = compact || keyboard > 0;
  const searchBar = (
    <View style={styles.search}>
      <Search size={18} color={colors.body} />
      <TextInput ref={input} disableFullscreenUI style={styles.input} value={query} onChangeText={update} placeholder={T.findRule}
        accessibilityLabel={T.findRule} placeholderTextColor="#50685e" autoCorrect={false} returnKeyType="search" />
      {!!query && (
        <Pressable accessibilityRole="button" accessibilityLabel={T.clearSearch} onPress={() => { update(''); input.current?.focus(); }} style={styles.clear}>
          <X size={18} color={colors.body} />
        </Pressable>
      )}
    </View>
  );
  const header = (
    <>
      <View style={styles.header}>
        <Btn icon={ChevronLeft} iconOnly label={T.record.back} onPress={onClose} />
        {!keyboard && <Text accessibilityRole="header" style={styles.title}>{T.rulesPage.pageTitle}</Text>}
        <View style={inline ? styles.inlineSearch : styles.fullSearch}>{searchBar}</View>
      </View>
      {!search && !keyboard && (
        <Choices<boolean> options={[false, true]} value={patterns}
          label={(v) => v ? T.patternTab : T.guideTab} onChange={(v) => { setPatterns(v); top(); }} />
      )}
    </>
  );
  return (
    <Felt style={[screenInsets(width, height), keyboard > bottom && { paddingBottom: keyboard - bottom + space.small }]}>
      {!short && header}
      <ScrollView ref={list} keyboardDismissMode={keyboardDismissMode} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {short && header}
        {!rules.length && !examples.length && <Text style={styles.empty}>{T.noRule}</Text>}
        {!!rules.length && (
          <View style={styles.heading}>
            <BookOpen size={17} color={colors.highlight} />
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
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  title: { flex: 1, ...typography.title, color: colors.light },
  fullSearch: { flexBasis: '100%' },
  inlineSearch: { flex: 1.3 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.paper, paddingLeft: 12, borderRadius: 12 },
  input: { flex: 1, minHeight: size.control, fontSize: 16, color: colors.ink },
  clear: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 9, paddingBottom: 24, maxWidth: 980, width: '100%', alignSelf: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  section: { color: colors.highlight, fontSize: 15, fontWeight: '800', paddingVertical: 4 },
  patterns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pattern: { flexGrow: 1, flexBasis: 292, flexShrink: 1 },
  card: { backgroundColor: colors.pine, borderRadius: 14, padding: 12, gap: 6 },
  name: { flexGrow: 1, flexShrink: 1, color: colors.light, fontSize: 16, fontWeight: '900' },
  fan: { color: '#573c0b', backgroundColor: colors.highlight, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, overflow: 'hidden', fontSize: 12, fontWeight: '800' },
  description: { color: '#e0f1e6', fontSize: 14, lineHeight: 21 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 1, marginTop: 2 },
  empty: { color: colors.light, padding: 20, textAlign: 'center' },
});
