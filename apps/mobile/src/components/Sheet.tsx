/** A centered panel over a dimmed backdrop, used for dialogs and forms. */
import { colors, size, space, typography } from '../theme';
import { X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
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
  const { height, width: windowWidth, fontScale } = useWindowDimensions();
  const compact = height < 430 || windowWidth < 360;
  const edges = useOverlayEdges(compact ? space.small : space.group);
  const available = height - Number(edges.paddingTop) - Number(edges.paddingBottom);
  const flow = fontScale >= 1.35 || available < 240;
  useBackPress(() => {
    onClose?.();
    return !!onClose;
  });
  const heading = (
    <>
      <View style={[styles.header, flow && !!headerAction && styles.stacked]}>
        <Text accessibilityRole="header" style={[styles.title, flow && !!headerAction && styles.fullTitle]}>{title}</Text>
        {headerAction}
        {onClose && <Btn icon={X} iconOnly label={T.close} onPress={onClose} />}
      </View>
      {toolbar && <View style={styles.toolbar}>{toolbar}</View>}
    </>
  );
  const actions = footer && <View style={styles.footer}>{footer}</View>;
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={[styles.backdrop, edges]}>
      <View style={[styles.frame, { maxWidth: width }, !!toolbar && styles.tabbed]}>
        <View style={[styles.panel, compact && styles.compact]}>
          {!flow && heading}
          <ScrollView key={contentKey} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {flow && heading}
            <View style={styles.body}>{children}</View>
            {flow && actions}
          </ScrollView>
          {!flow && actions}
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
    minHeight: size.control,
    color: colors.ink,
    fontSize: 16,
    minWidth: 160,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  label: { ...typography.label, color: colors.ink },
  field: { gap: space.small },
  /** A switch with its label: long labels wrap beside the switch instead of dropping under it. */
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  switchLabel: { flexShrink: 1 },
  hint: { ...typography.hint, color: colors.muted },
  error: { ...typography.hint, color: colors.danger },
});

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: { width: '100%', maxHeight: '100%' },
  // Keep the toolbar in place when the selected section changes height.
  tabbed: { height: '100%', maxHeight: 480 },
  panel: { backgroundColor: colors.paper, borderRadius: size.panelRadius, width: '100%', maxHeight: '100%', paddingHorizontal: space.panel, paddingVertical: space.group },
  compact: { paddingHorizontal: space.group, paddingVertical: space.row },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: space.row },
  fullTitle: { flex: 0, flexBasis: 'auto' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 40, paddingBottom: 8, borderBottomWidth: 1, borderColor: colors.line },
  toolbar: { paddingTop: 10 },
  title: { flex: 1, marginRight: 8, ...typography.title, color: colors.ink },
  footer: { paddingTop: 8, borderTopWidth: 1, borderColor: colors.line },
  body: { gap: 10, paddingTop: 10, paddingBottom: 6 },
});
