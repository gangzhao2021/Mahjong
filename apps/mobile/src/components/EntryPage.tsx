import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Felt } from './Felt';
import { TileFan } from './TileFan';
import { useKeyboardHeight } from './useKeyboardHeight';

/** A single scroll area keeps the whole form reachable above the keyboard. */
export function EntryPage({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const keyboard = useKeyboardHeight();
  const { bottom } = useSafeAreaInsets();
  return (
    <Felt style={{ paddingBottom: Math.max(0, keyboard - bottom) }}>
      <ScrollView contentContainerStyle={styles.root} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={styles.box}>{children}</View>
        {footer}
      </ScrollView>
    </Felt>
  );
}

export function EntryTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  const { height } = useWindowDimensions();
  return (
    <View style={styles.heading}>
      <TileFan width={height < 420 ? 22 : 27} />
      <View style={styles.copy}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 12, gap: 12 },
  box: { width: '100%', maxWidth: 480, backgroundColor: '#fdfaf2', borderRadius: 20, padding: 16, gap: 12 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 16, backgroundColor: '#123e32', borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16 },
  copy: { flex: 1, gap: 2 },
  title: { color: '#fffaf0', fontSize: 21, fontWeight: '900' },
  subtitle: { color: '#ffe082', fontWeight: '700', fontSize: 13 },
});
