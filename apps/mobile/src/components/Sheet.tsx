/** A centered panel over a dimmed backdrop, used for dialogs and forms. */
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { T } from '../strings';
import { Btn } from './ActionBar';
import { useOverlayEdges } from './Felt';
import { useBackPress } from './useBackPress';

export function Sheet({ title, onClose, children, width = 520, headerAction, toolbar, contentKey, footer }: {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  width?: number;
  headerAction?: ReactNode;
  toolbar?: ReactNode;
  contentKey?: string;
  footer?: ReactNode;
}) {
  const edges = useOverlayEdges(12);
  useBackPress(() => {
    onClose?.();
    return !!onClose;
  });
  return (
    <View accessibilityViewIsModal style={[styles.backdrop, edges]}>
      <View style={[styles.frame, { maxWidth: width }, !!toolbar && styles.tabbed]}>
        <View style={styles.panel}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            {headerAction}
            {onClose && <Btn label={T.close} onPress={onClose} />}
          </View>
          {toolbar && <View style={styles.toolbar}>{toolbar}</View>}
          <ScrollView key={contentKey} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">{children}</ScrollView>
          {footer && <View style={styles.footer}>{footer}</View>}
        </View>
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
    backgroundColor: 'rgba(5,23,18,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: { width: '100%', maxHeight: '100%' },
  // Keep the toolbar in place when the selected section changes height.
  tabbed: { height: '100%', maxHeight: 480 },
  panel: { backgroundColor: '#fdfaf2', borderRadius: 19, width: '100%', maxHeight: '100%', paddingHorizontal: 15, paddingVertical: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 40, paddingBottom: 8, borderBottomWidth: 1, borderColor: '#d9ded4' },
  toolbar: { paddingTop: 10 },
  title: { flex: 1, marginRight: 8, fontSize: 19, fontWeight: '800', color: '#153f32' },
  footer: { paddingTop: 8, borderTopWidth: 1, borderColor: '#d9ded4' },
  body: { gap: 10, paddingTop: 10, paddingBottom: 6 },
});
