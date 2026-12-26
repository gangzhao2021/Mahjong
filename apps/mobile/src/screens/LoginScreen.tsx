/** Login methods by region (PRD §19): guest / Apple / Google, or phone / WeChat / Apple in China. */
import { colors } from '../theme';
import type { LoginMethod, ServerInfo } from '@mahjong/protocol';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { mobileNumber, smsFormat } from '../auth/fields';
import { appleAvailable, signInWithApple, signInWithGoogle, signInWithWechat, SignInUnavailable } from '../auth/social';
import { BookOpen, UserRound } from 'lucide-react-native';
import { FormInput } from '../components/FormScroll';
import { Btn } from '../components/ActionBar';
import { EntryPage, EntryTitle } from '../components/EntryPage';
import { formStyles } from '../components/Sheet';
import { api, ApiError } from '../net/api';
import { getDeviceId, GuestStorageError } from '../net/deviceId';
import { AGE_RATING } from '../config';
import { T } from '../strings';
import { LegalLinks } from './ConsentScreen';
import { LanguagePicker } from '../components/LanguagePicker';

export function errorText(e: unknown): string {
  if (e instanceof GuestStorageError) return T.guestStorageError;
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
  warning: string | null;
  onLoggedIn(token: string): Promise<void>;
  onOpenTutorial(): void;
}

export function LoginScreen({ info, warning, onLoggedIn, onOpenTutorial }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signingIn = useRef(false);
  const mounted = useRef(false);
  const [hasApple, setHasApple] = useState(false);

  useEffect(() => {
    mounted.current = true;
    void appleAvailable().then(setHasApple);
    return () => { mounted.current = false; };
  }, []);

  const run = async (method: LoginMethod, getCredentials: () => Promise<Record<string, unknown> | null>) => {
    if (signingIn.current) return;
    signingIn.current = true;
    setBusy(true);
    setError(null);
    try {
      const credentials = await getCredentials();
      if (!credentials || !mounted.current) return;
      const session = await api.login(method, credentials);
      if (mounted.current) {
        try {
          await onLoggedIn(session.token);
        } catch {
          void api.logout(session.token).catch(() => undefined);
          setError(T.sessionStorageError);
        }
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      signingIn.current = false;
      setBusy(false);
    }
  };

  const methods = info.loginMethods;
  const china = info.region === 'china';
  const advisory = china && (
    <View style={styles.advisory}>
      <Text style={styles.advisoryText}>{T.healthAdvice}</Text>
      <Text style={styles.ageRating}>{T.ageRating(AGE_RATING)}</Text>
    </View>
  );
  return (
    <EntryPage footer={advisory}>
      <EntryTitle title={T.brand} subtitle={T.login.title} />
      {warning && <Text accessibilityRole="alert" style={formStyles.error}>{warning}</Text>}
      {!china && <LanguagePicker label={false} />}
      <Text style={formStyles.hint}>{T.login.privacy}</Text>
      {methods.includes('phone') && (
        <PhoneLogin busy={busy} onSubmit={(phone, code) => run('phone', async () => ({ phone, code }))} onError={setError} />
      )}
      {error && <Text accessibilityRole="alert" style={formStyles.error}>{error}</Text>}
      {busy && (
        <View style={styles.pending}>
          <ActivityIndicator color={colors.selected} />
          <Text accessibilityLiveRegion="polite" style={formStyles.label}>{T.signingIn}</Text>
        </View>
      )}
      {methods.includes('wechat') && <Btn label={T.login.wechat} disabled={busy} onPress={() => run('wechat', () => credentialsFor('wechat'))} />}
      {methods.includes('apple') && hasApple && (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
          cornerRadius={13}
          style={styles.appleButton}
          onPress={() => run('apple', () => credentialsFor('apple'))}
        />
      )}
      {methods.includes('google') && <Btn label={T.login.google} disabled={busy} onPress={() => run('google', () => credentialsFor('google'))} />}
      {methods.includes('guest') && (
        <Btn
          icon={UserRound}
          label={china ? T.login.guestTrial : T.login.guest}
          primary={!china}
          disabled={busy}
          onPress={() => run('guest', async () => ({ deviceId: await getDeviceId() }))}
        />
      )}
      <Text style={formStyles.hint}>{T.crossDevice}</Text>
      <Btn icon={BookOpen} label={T.tutorial.fromLogin} onPress={onOpenTutorial} />
      <LegalLinks />
    </EntryPage>
  );
}

export function PhoneLogin({ busy, onSubmit, onError }: { busy: boolean; onSubmit(phone: string, code: string): void; onError(message: string | null): void }) {
  const nextField = useRef<TextInput>(null);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [codeTouched, setCodeTouched] = useState(false);
  const number = mobileNumber(phone);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (!sending && sentTo && sentTo === number && cooldown === 60) nextField.current?.focus();
  }, [sending, sentTo, number, cooldown]);

  const send = async () => {
    if (!number || sending || busy || cooldown > 0) return;
    setSending(true);
    onError(null);
    try {
      await api.sendSmsCode(number);
      setSentTo(number);
      setCooldown(60);
    } catch (e) {
      onError(errorText(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={styles.phone}>
      <Text style={formStyles.label}>{T.login.phonePlaceholder}</Text>
      <FormInput returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => nextField.current?.focus()}
        style={styles.input} accessibilityLabel={T.login.phonePlaceholder} keyboardType="phone-pad"
        autoComplete="tel" value={phone} editable={!busy && !sending} maxLength={24}
        onBlur={() => setPhoneTouched(true)}
        onChangeText={(next) => {
          if (mobileNumber(next) !== number) {
            setCode('');
            setCodeTouched(false);
          }
          setPhone(next);
          onError(null);
        }}
      />
      {phoneTouched && !!phone && !number && <Text accessibilityRole="alert" style={formStyles.error}>{T.loginErrors.invalidPhone}</Text>}
      <Text style={formStyles.label}>{T.login.codePlaceholder}</Text>
      <View style={styles.codeRow}>
        <FormInput inputRef={nextField} returnKeyType="done"
          style={[styles.input, styles.code]} accessibilityLabel={T.login.codePlaceholder}
          value={code} onChangeText={(v) => { setCode(v); onError(null); }} editable={!busy && !sending}
          keyboardType="number-pad" autoComplete="one-time-code" onBlur={() => setCodeTouched(true)} maxLength={6}
        />
        <Btn label={sending ? T.sendingCode : cooldown > 0 ? T.login.resend(cooldown) : T.login.sendCode}
          disabled={busy || sending || cooldown > 0 || !number} onPress={send} />
      </View>
      {codeTouched && !!code && !smsFormat(code) ? (
        <Text accessibilityRole="alert" style={formStyles.error}>{T.smsHint}</Text>
      ) : cooldown > 0 && sentTo === number ? (
        <Text accessibilityLiveRegion="polite" style={formStyles.hint}>{T.smsSent}</Text>
      ) : null}
      <Btn label={T.login.submit} primary disabled={busy || sending || !number || !smsFormat(code)}
        onPress={() => number && onSubmit(number, code)} />
    </View>
  );
}

const styles = StyleSheet.create({
  pending: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  phone: { gap: 7 },
  input: { ...formStyles.input, minWidth: 0, fontVariant: ['tabular-nums'] },
  codeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  code: { flexGrow: 1, flexBasis: 128, paddingHorizontal: 8 },
  appleButton: { width: '100%', height: 44 },
  advisory: { width: '100%', maxWidth: 480, flexDirection: 'row', alignItems: 'center', gap: 12 },
  advisoryText: { flex: 1, color: colors.light, lineHeight: 18, fontSize: 12, textAlign: 'center' },
  ageRating: { color: colors.felt, backgroundColor: colors.light, fontWeight: '800', fontSize: 12, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, overflow: 'hidden' },
});
