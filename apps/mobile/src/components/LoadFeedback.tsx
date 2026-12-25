import { RefreshCw } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { T } from '../strings';
import { Btn } from './ActionBar';

export function LoadFeedback({ failed, onRetry, dark }: { failed: boolean; onRetry(): void; dark?: boolean }) {
  return (
    <View style={styles.feedback}>
      {failed ? (
        <>
          <Text accessibilityRole="alert" style={{ color: dark ? '#ffdbcb' : '#9c3024' }}>{T.record.loadFailed}</Text>
          <Btn icon={RefreshCw} label={T.retry} onPress={onRetry} />
        </>
      ) : (
        <ActivityIndicator color={dark ? '#ffe082' : '#17543f'} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  feedback: { paddingVertical: 16, gap: 10, alignItems: 'center' },
});
