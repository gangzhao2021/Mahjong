import { CircleAlert, RefreshCw } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { T } from '../strings';
import { Btn } from './ActionBar';

export function LoadFeedback({ failed, onRetry, dark }: { failed: boolean; onRetry(): void; dark?: boolean }) {
  return (
    <View style={styles.feedback}>
      {failed ? (
        <>
          <CircleAlert color={dark ? '#ffdbcb' : '#9c3024'} size={25} />
          <Text accessibilityRole="alert" style={[styles.label, { color: dark ? '#ffdbcb' : '#9c3024' }]}>{T.record.loadFailed}</Text>
          <Btn icon={RefreshCw} label={T.retry} primary onPress={onRetry} />
        </>
      ) : (
        <View style={styles.loading}>
          <ActivityIndicator color={dark ? '#ffe082' : '#17543f'} />
          <Text accessibilityLiveRegion="polite" style={[styles.label, { color: dark ? '#fff5d8' : '#17543f' }]}>{T.loading}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontWeight: '600', textAlign: 'center', lineHeight: 21 },
  loading: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  feedback: { paddingVertical: 12, gap: 10, alignItems: 'center' },
});
