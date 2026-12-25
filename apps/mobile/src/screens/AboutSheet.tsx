/** About (PRD Appendix D.7): version, AI disclosure, legal links and China filing numbers. */
import { colors, typography } from '../theme';
import Constants from 'expo-constants';
import { Bot, Coins } from 'lucide-react-native';
import { EntryTitle } from '../components/EntryPage';
import { StyleSheet, Text, View } from 'react-native';
import { Sheet, formStyles } from '../components/Sheet';
import { APP_FILING_NUMBER, ICP_NUMBER } from '../config';
import { T } from '../strings';
import { LegalLinks } from './ConsentScreen';

export function AboutSheet({ china, onClose }: { china: boolean; onClose(): void }) {
  return (
    <Sheet title={T.about.title} onClose={onClose} width={480}>
      <EntryTitle title={T.brand} subtitle={T.about.version(Constants.expoConfig?.version ?? '—')} />
      <View style={styles.row}>
        <Bot size={21} color={colors.ink} />
        <View style={styles.copy}>
          <Text style={styles.heading}>{T.aiLabel}</Text>
          <Text style={styles.body}>{T.about.ai}</Text>
        </View>
      </View>
      <View style={styles.row}>
        <Coins size={21} color={colors.ink} />
        <View style={styles.copy}>
          <Text style={styles.heading}>{T.coinLabel}</Text>
          <Text style={styles.body}>{T.about.coins}</Text>
        </View>
      </View>
      <LegalLinks />
      {china && ICP_NUMBER && <Text style={formStyles.hint}>{T.about.icp(ICP_NUMBER)}</Text>}
      {china && APP_FILING_NUMBER && <Text style={formStyles.hint}>{T.about.appFiling(APP_FILING_NUMBER)}</Text>}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, paddingVertical: 4 },
  copy: { flex: 1, gap: 4 },
  heading: { ...typography.section, color: colors.ink },
  body: { color: colors.body, fontSize: 14, lineHeight: 21 },
});
