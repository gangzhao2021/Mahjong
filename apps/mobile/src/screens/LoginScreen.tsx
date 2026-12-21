/** Login methods by region (PRD §19): guest / Apple / Google, or phone / WeChat / Apple in China. */
import type { AccountSummary, LoginMethod, ServerInfo } from '@mahjong/protocol';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { appleAvailable, signInWithApple, signInWithGoogle, signInWithWechat, SignInUnavailable } from '../auth/social';
import { BookOpen } from 'lucide-react-native';
import { Btn } from '../components/ActionBar';
import { Felt } from '../components/Felt';
import { TileFan } from '../components/TileFan';
import { useKeyboardHeight } from '../components/useKeyboardHeight';
import { formStyles } from '../components/Sheet';
import { api, ApiError } from '../net/api';
import { getDeviceId } from '../net/deviceId';
import { AGE_RATING } from '../config';
import { T } from '../strings';
import { LegalLinks } from './ConsentScreen';
import { LanguagePicker } from '../components/LanguagePicker';

export function errorText(e: unknown): string {
  if (e instanceof SignInUnavailable) return T.login.unavailable;
  if (e instanceof ApiError) return T.loginErrors[e.code] ?? T.loginErrors.serverError;
  return T.loginErrors.serverError;
}

/** Collects credentials for one method; shared by login and account linking. */
export async function credentialsFor(method: Exclude<LoginMethod, 'guest' | 'phone'>): Promise<Record<string, unknown> | null> {
  switch (method) {
    case 'apple':
      return signInWithApple();
    case 'google':
      return signInWithGoogle();
    case 'wechat':
      return signInWithWechat();
  }
}

interface Props {
  info: ServerInfo;
  onLoggedIn(token: string, account: AccountSummary): void;
  onOpenTutorial(): void;
}

export function LoginScreen({ info, onLoggedIn, onOpenTutorial }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasApple, setHasApple] = useState(false);

  useEffect(() => {
    void appleAvailable().then(setHasApple);
  }, []);

  const run = async (method: LoginMethod, getCredentials: () => Promise<Record<string, unknown> | null>) => {
    setBusy(true);
    setError(null);
    try {
      const credentials = await getCredentials();
      if (!credentials) return;
      const session = await api.login(method, credentials);
      onLoggedIn(session.token, session.account);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const methods = info.loginMethods;
  const keyboard = useKeyboardHeight();
  const insets = useSafeAreaInsets();
  return (
    <Felt style={{ paddingBottom: Math.max(0, keyboard - insets.bottom) }}>
      <ScrollView contentContainerStyle={styles.root} keyboardShouldPersistTaps="handled">
        <TileFan width={44} />
        <Text style={styles.title}>{T.appTitle}</Text>
        <View style={styles.box}>
          {methods.includes('phone') && <PhoneLogin busy={busy} onSubmit={(phone, code) => run('phone', async () => ({ phone, code }))} onError={setError} />}
          <View style={formStyles.row}>
            {methods.includes('wechat') && <Btn label={T.login.wechat} primary disabled={busy} onPress={() => run('wechat', () => credentialsFor('wechat'))} />}
            {methods.includes('apple') && hasApple && (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={20}
                style={styles.appleButton}
                onPress={() => run('apple', () => credentialsFor('apple'))}
              />
            )}
            {methods.includes('google') && <Btn label={T.login.google} disabled={busy} onPress={() => run('google', () => credentialsFor('google'))} />}
            {methods.includes('guest') && (
              <Btn
                label={info.region === 'china' ? T.login.guestTrial : T.login.guest}
                primary={info.region !== 'china'}
                disabled={busy}
                onPress={() => run('guest', async () => ({ deviceId: await getDeviceId() }))}
              />
            )}
          </View>
          {error && <Text style={formStyles.error}>{error}</Text>}
          <Btn icon={BookOpen} label={T.tutorial.fromLogin} onPress={onOpenTutorial} />
          <Text style={formStyles.hint}>{T.login.privacy}</Text>
          <LegalLinks />
          {info.region !== 'china' && <LanguagePicker label={false} />}
        </View>
        {info.region === 'china' && (
          <View style={styles.advisory}>
            <Text style={styles.advisoryText}>{T.healthAdvice}</Text>
            <Text style={styles.ageRating}>{T.ageRating(AGE_RATING)}</Text>
          </View>
        )}
      </ScrollView>
    </Felt>
  );
}

export function PhoneLogin({ busy, onSubmit, onError }: { busy: boolean; onSubmit(phone: string, code: string): void; onError(message: string | null): void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const send = async () => {
    onError(null);
    try {
      await api.sendSmsCode(phone);
      setCooldown(60);
    } catch (e) {
      onError(errorText(e));
    }
  };

  return (
    <View style={styles.phone}>
      <View style={formStyles.row}>
        <TextInput style={formStyles.input} value={phone} onChangeText={setPhone} placeholder={T.login.phonePlaceholder} keyboardType="phone-pad" maxLength={14} />
        <Btn label={cooldown > 0 ? T.login.resend(cooldown) : T.login.sendCode} disabled={cooldown > 0 || phone.length < 11} onPress={send} />
      </View>
      <View style={formStyles.row}>
        <TextInput style={formStyles.input} value={code} onChangeText={setCode} placeholder={T.login.codePlaceholder} keyboardType="number-pad" maxLength={6} />
        <Btn label={T.login.submit} primary disabled={busy || code.length !== 6} onPress={() => onSubmit(phone, code)} />
      </View>
    </View>
  );
}

const PADDING = 16;

const styles = StyleSheet.create({
  root: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: PADDING, gap: 12 },
  title: { textAlign: 'center', fontSize: 30, fontWeight: '900', color: '#fff8e1' },
  box: { width: '100%', backgroundColor: 'rgba(253,250,242,0.96)', borderRadius: 16, padding: 16, gap: 12, alignItems: 'center', maxWidth: 560 },
  phone: { gap: 8 },
  appleButton: { width: 200, height: 40 },
  advisory: { width: '100%', maxWidth: 560, flexDirection: 'row', alignItems: 'center', gap: 12 },
  advisoryText: { flex: 1, color: '#c8e6c9', fontSize: 11, textAlign: 'center' },
  ageRating: { color: '#1f6b47', backgroundColor: '#fff8e1', fontWeight: '800', fontSize: 12, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, overflow: 'hidden' },
});
