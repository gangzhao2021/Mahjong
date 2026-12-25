import { colors, size, typography, pressed as pressFeedback } from '../theme';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export function Choices<V extends string | number | boolean | null>({ options, value, label, onChange, role = 'button' }: {
  options: readonly V[];
  role?: 'button' | 'tab';
  value: V;
  label(v: V): string;
  onChange(v: V): void;
}) {
  return (
    <View style={styles.choices}>
      {options.map((v) => (
        <Pressable key={String(v)} accessibilityRole={role} accessibilityState={{ selected: v === value }}
          style={({ pressed }) => [styles.option, v === value && styles.selected, pressed && pressFeedback]} onPress={() => onChange(v)}>
          <Text style={[styles.optionText, v === value && styles.active]}>{label(v)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  choices: { flexDirection: 'row', backgroundColor: colors.soft, borderRadius: size.radius, padding: 3, gap: 2 },
  option: { flex: 1, minHeight: size.tool, minWidth: 0, paddingHorizontal: 3, paddingVertical: 5, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  selected: { backgroundColor: colors.selected },
  optionText: { ...typography.hint, color: colors.ink, fontWeight: '700', textAlign: 'center' },
  active: { color: colors.light },
});
