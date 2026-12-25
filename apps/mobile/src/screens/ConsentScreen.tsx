/**
 * First-launch privacy consent (PRD Appendix C, D.7): shown before login,
 * before any device identifier is generated or personal data is sent.
 * Declining keeps the offline tutorial available.
 */
import { colors, pressed as pressFeedback } from '../theme';
import { ArrowUpRight, BookOpen, Check, FileText, Layers, ShieldCheck } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { useViewport } from '../components/useViewport';
import { EntryPage, EntryTitle } from '../components/EntryPage';
import { LanguagePicker } from '../components/LanguagePicker';
import { formStyles } from '../components/Sheet';
import { MIN_AGE, SERVER_HTTP } from '../config';
import { getLocale, T } from '../strings';

const KEY = 'mahjong.consent';
/** Bump when the policy changes materially, so players are asked again. */
export const CONSENT_VERSION = '2026-10-07';

export async function loadConsent(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === CONSENT_VERSION;
  } catch {
    return false;
  }
}

const documents = { terms: FileText, privacy: ShieldCheck, sdks: Layers };
type DocumentName = keyof typeof documents;

export function LegalLinks({ privacyOnly = false }: { privacyOnly?: boolean }) {
  const [failed, setFailed] = useState(false);
  const open = async (page: DocumentName) => {
    setFailed(false);
    try {
      await Linking.openURL(`${SERVER_HTTP}/legal/${page}?lang=${getLocale()}`);
    } catch {
      setFailed(true);
    }
  };
  const pages: DocumentName[] = privacyOnly ? ['privacy'] : ['terms', 'privacy', 'sdks'];
  return (
    <View style={styles.documents}>
      {pages.map((page, i) => {
        const Icon = documents[page];
        return (
          <Pressable key={page} accessibilityRole="link" onPress={() => open(page)}
            style={({ pressed }) => [styles.document, i > 0 && styles.divider, pressed && styles.pressed]}>
            <Icon size={18} color="#35634e" />
            <Text style={styles.link}>{privacyOnly ? T.guardian.policy : T.legal[page]}</Text>
            <ArrowUpRight size={16} color="#35634e" />
          </Pressable>
        );
      })}
      {failed && <Text accessibilityRole="alert" style={formStyles.error}>{T.legalError}</Text>}
    </View>
  );
}

/** Kept outside the component: switching language remounts the whole app (see index.ts), which would untick the box. */
const ageBox = { checked: false };

/**
 * `global`: the global build offers 中文 / English before anything else and asks the player to
 * confirm their age (the China build is always Chinese and verifies age by real name instead).
 */
export function ConsentScreen({ onAgree, onOpenTutorial, global }: { onAgree(): void; onOpenTutorial(): void; global: boolean }) {
  const { large } = useViewport();
  const [declined, setDeclined] = useState(false);
  const [oldEnough, setOldEnough] = useState(ageBox.checked);
  const toggleAge = () => {
    ageBox.checked = !oldEnough;
    setOldEnough(ageBox.checked);
  };
  const agree = async () => {
    try {
      await AsyncStorage.setItem(KEY, CONSENT_VERSION);
    } catch {
      // Asked again next launch.
    }
    onAgree();
  };
  return (
    <EntryPage>
      <EntryTitle title={T.consent.title} />
      {global && <LanguagePicker label={false} />}
      <Text style={styles.body}>{declined ? T.consent.declined : T.consent.body}</Text>
      <LegalLinks />
      {global && !declined && (
        <Pressable style={styles.check} onPress={toggleAge} accessibilityRole="checkbox"
          accessibilityLabel={T.consent.ageConfirm(MIN_AGE)} accessibilityState={{ checked: oldEnough }}>
          <View style={[styles.checkMark, oldEnough && styles.checked]}>
            {oldEnough && <Check size={16} strokeWidth={3} color="#fff" />}
          </View>
          <Text style={[styles.body, styles.age]}>{T.consent.ageConfirm(MIN_AGE)}</Text>
        </Pressable>
      )}
      {declined ? (
        <Btn label={T.consent.reread} primary onPress={() => setDeclined(false)} />
      ) : (
        <View style={large ? formStyles.field : styles.actions}>
          <Btn label={T.consent.decline} onPress={() => setDeclined(true)} />
          <View style={!large && styles.agree}>
            <Btn label={T.consent.agree} primary disabled={global && !oldEnough} onPress={agree} />
          </View>
        </View>
      )}
      <Pressable accessibilityRole="button" onPress={onOpenTutorial} style={styles.offline}>
        <BookOpen size={18} color="#195a45" />
        <Text style={styles.offlineLabel}>{T.tutorial.offline}</Text>
      </Pressable>
    </EntryPage>
  );
}

const styles = StyleSheet.create({
  offline: { flexDirection: 'row', justifyContent: 'center', gap: 7, alignItems: 'center', minHeight: 40 },
  offlineLabel: { fontWeight: '800', color: '#195a45', flexShrink: 1 },
  body: { color: colors.body, fontSize: 14, lineHeight: 22 },
  documents: { backgroundColor: '#ebefe7', borderRadius: 12, paddingHorizontal: 12 },
  document: { flexDirection: 'row', alignItems: 'center', minHeight: 43, gap: 8, paddingVertical: 6 },
  divider: { borderTopWidth: 1, borderColor: '#d4dfd4' },
  pressed: pressFeedback,
  link: { flex: 1, fontWeight: '700', color: '#174c39' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  age: { flexShrink: 1, fontWeight: '700' },
  checkMark: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#23604a', alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: '#23604a' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  agree: { flex: 1 },
});
