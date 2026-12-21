/**
 * First-launch privacy consent (PRD Appendix C, D.7): shown before login,
 * before any device identifier is generated or personal data is sent.
 * Declining keeps the offline tutorial available.
 */
import { BookOpen } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { Felt } from '../components/Felt';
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

export const openLegal = (page: 'privacy' | 'terms' | 'sdks') => void Linking.openURL(`${SERVER_HTTP}/legal/${page}?lang=${getLocale()}`).catch(() => undefined);

export function LegalLinks() {
  return (
    <View style={formStyles.row}>
      <Text style={styles.link} accessibilityRole="link" onPress={() => openLegal('terms')}>
        {T.legal.terms}
      </Text>
      <Text style={styles.link} accessibilityRole="link" onPress={() => openLegal('privacy')}>
        {T.legal.privacy}
      </Text>
      <Text style={styles.link} accessibilityRole="link" onPress={() => openLegal('sdks')}>
        {T.legal.sdks}
      </Text>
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
    <Felt>
      <ScrollView contentContainerStyle={styles.root}>
        <View style={styles.box}>
          <Text style={styles.title}>{T.consent.title}</Text>
          <Text style={styles.body}>{declined ? T.consent.declined : T.consent.body}</Text>
          <LegalLinks />
          {global && <LanguagePicker label={false} />}
          {global && !declined && (
            <Pressable style={styles.check} onPress={toggleAge} accessibilityRole="checkbox" accessibilityState={{ checked: oldEnough }} hitSlop={8}>
              <Text style={styles.checkMark}>{oldEnough ? '☑' : '☐'}</Text>
              <Text style={[styles.body, styles.age]}>{T.consent.ageConfirm(MIN_AGE)}</Text>
            </Pressable>
          )}
          <View style={formStyles.row}>
            {declined ? (
              <Btn label={T.consent.reread} primary onPress={() => setDeclined(false)} />
            ) : (
              <>
                <Btn label={T.consent.decline} onPress={() => setDeclined(true)} />
                <Btn label={T.consent.agree} primary disabled={global && !oldEnough} onPress={agree} />
              </>
            )}
          </View>
          <Pressable accessibilityRole="button" onPress={onOpenTutorial} style={styles.offline}>
            <BookOpen size={18} color="#195a45" />
            <Text style={styles.offlineLabel}>{T.tutorial.offline}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </Felt>
  );
}

const styles = StyleSheet.create({
  root: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  offline: { flexDirection: 'row', gap: 7, alignItems: 'center', minHeight: 40 },
  offlineLabel: { fontWeight: '800', color: '#195a45' },
  box: { width: '100%', backgroundColor: 'rgba(253,250,242,0.97)', borderRadius: 16, padding: 16, gap: 10, alignItems: 'center', maxWidth: 560 },
  title: { fontSize: 22, fontWeight: '800', color: '#3e2723' },
  body: { color: '#37474f', lineHeight: 22 },
  link: { color: '#1565c0', textDecorationLine: 'underline' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  age: { flexShrink: 1 },
  checkMark: { fontSize: 22, color: '#1f6b47' },
});
