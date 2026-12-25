/** Catches render crashes, reports them, and offers a way back instead of a blank screen. */
import { colors, typography } from '../theme';
import { Component, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { reportError } from '../net/crash';
import { T } from '../strings';
import { Btn } from './ActionBar';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    reportError(error, { source: 'render', componentStack: info.componentStack?.slice(0, 1500) });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={styles.panel}>
          <Text accessibilityRole="alert" style={styles.title}>{T.crashTitle}</Text>
          <Text style={styles.text}>{T.crashText}</Text>
          <Btn label={T.crashRetry} primary onPress={() => this.setState({ failed: false })} />
        </View>
      </ScrollView>
    );
  }
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.pine },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  panel: { width: '100%', maxWidth: 380, gap: 14, borderRadius: 18, backgroundColor: colors.paper, padding: 20 },
  title: { ...typography.title, color: colors.ink, textAlign: 'center' },
  text: { ...typography.body, color: colors.body, textAlign: 'center' },
});
