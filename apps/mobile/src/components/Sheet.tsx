/** A centered panel over a dimmed backdrop, used for dialogs and forms. */
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { T } from '../strings';
import { Btn } from './ActionBar';
import { useOverlayEdges } from './Felt';
import { useBackPress } from './useBackPress';

export function Sheet({ title, onClose, children, width = 520, headerAction, footer }: {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  width?: number;
  headerAction?: ReactNode;
  footer?: ReactNode;
}) {
  const edges = useOverlayEdges(12);
  useBackPress(() => {
    onClose?.();
    return !!onClose;
  });
  return (
    <View style={[styles.backdrop, edges]}>
      <View style={[styles.panel, { maxWidth: width }]}>
        <View style={styles.header}>
          <Text style={styles.title}>{title}</Text>
          {headerAction}
          {onClose && <Btn label={T.close} onPress={onClose} />}
        </View>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        {footer && <View style={styles.footer}>{footer}</View>}
      </View>
    </View>
  );
}

export const formStyles = StyleSheet.create({
  input: {
    backgroundColor: '#fff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#cfd8dc',
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    minWidth: 160,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  label: { color: '#37474f', fontSize: 14, fontWeight: '600' },
  /** A switch with its label: long labels wrap beside the switch instead of dropping under it. */
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  switchLabel: { flexShrink: 1 },
  hint: { color: '#56676e', fontSize: 12 },
  error: { color: '#c62828', fontSize: 13 },
});

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panel: { backgroundColor: '#fdfaf2', borderRadius: 16, width: '100%', maxHeight: '100%', padding: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  title: { flex: 1, marginRight: 8, fontSize: 19, fontWeight: '800', color: '#3e2723' },
  footer: { paddingTop: 8, borderTopWidth: 1, borderColor: '#d9ded4' },
  body: { gap: 10, paddingBottom: 4 },
});
