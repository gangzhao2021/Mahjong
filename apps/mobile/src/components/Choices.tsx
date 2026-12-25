import { Pressable, StyleSheet, Text, View } from 'react-native';

export function Choices<V extends string | number | boolean | null>({ options, value, label, onChange }: {
  options: readonly V[];
  value: V;
  label(v: V): string;
  onChange(v: V): void;
}) {
  return (
    <View style={styles.choices}>
      {options.map((v) => (
        <Pressable key={String(v)} accessibilityRole="button" accessibilityState={{ selected: v === value }}
          style={[styles.option, v === value && styles.selected]} onPress={() => onChange(v)}>
          <Text style={[styles.optionText, v === value && styles.active]}>{label(v)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  choices: { flexDirection: 'row', backgroundColor: '#e5ebe3', borderRadius: 13, padding: 3, gap: 2 },
  option: { flex: 1, minHeight: 40, paddingVertical: 6, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  selected: { backgroundColor: '#185140' },
  optionText: { color: '#285342', fontWeight: '700', fontSize: 13, textAlign: 'center' },
  active: { color: '#fffaf0' },
});
