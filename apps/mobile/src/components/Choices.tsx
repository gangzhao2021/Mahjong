import { useState } from 'react';
import { choiceColumns } from './viewport';
import { colors, size, typography, pressed as pressFeedback } from '../theme';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

export function Choices<V extends string | number | boolean | null>({ options, value, label, onChange, role = 'button' }: {
  options: readonly V[];
  role?: 'button' | 'tab';
  value: V;
  label(v: V): string;
  onChange(v: V): void;
}) {
  const { fontScale, width: screenWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const columns = choiceColumns(width || screenWidth, options.length, fontScale);
  const rows = options.length ? Math.ceil(options.length / columns) : 0;
  return (
    <View style={styles.choices} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      {Array.from({ length: rows }, (_, row) => (
        <View key={row} style={styles.row}>
          {options.slice(row * columns, (row + 1) * columns).map((v) => (
            <Pressable key={String(v)} accessibilityRole={role} accessibilityLabel={label(v)} accessibilityState={{ selected: v === value }}
              style={({ pressed }) => [styles.option, v === value && styles.selected, pressed && pressFeedback]} onPress={() => onChange(v)}>
              <Text style={[styles.optionText, v === value && styles.active]}>{label(v)}</Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 2 },
  choices: { backgroundColor: colors.soft, borderRadius: size.radius, padding: 3, gap: 2 },
  option: { flexGrow: 1, flexBasis: 0, minHeight: size.tool, minWidth: 0, paddingHorizontal: 3, paddingVertical: 5, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  selected: { backgroundColor: colors.selected },
  optionText: { ...typography.hint, color: colors.ink, fontWeight: '700', textAlign: 'center' },
  active: { color: colors.light },
});
