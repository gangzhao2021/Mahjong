/** Login methods by region (PRD §19): guest / Apple / Google, or phone / WeChat / Apple in China. */
import { colors } from '../theme';
import type { LoginMethod, ServerInfo } from '@mahjong/protocol';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { mobileNumber, smsFormat } from '../auth/fields';
import { credentialsFor, useLoginMethods } from '../auth/social';
import { AuthorizationError, SignInUnavailable } from '../auth/authorization';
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

export function errorText(e: unknown, method?: LoginMethod): string {
  if (e instanceof AuthorizationError) return T.login[e.reason];
  if (e instanceof ApiError && method === 'wechat' && e.code === 'invalidCode') return T.login.failed;
  if (e instanceof GuestStorageError) return T.guestStorageError;
  if (e instanceof SignInUnavailable) return T.login.unavailable;
  if (e instanceof ApiError) return T.loginErrors[e.code] ?? T.loginErrors.serverError;
  return T.loginErrors.serverError;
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
  const methods = useLoginMethods(info.loginMethods);
  const controller = useRef<AbortController | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [smsPending, setSmsPending] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);

  const run = async (method: LoginMethod, getCredentials: () => Promise<Record<string, unknown> | null>) => {
    if (signingIn.current || smsPending) return;
    signingIn.current = true;
    setBusy(true);
    setCancelled(false);
    setError(null);
    try {
      const credentials = await getCredentials();
      if (!mounted.current) return;
      if (!credentials) {
        setCancelled(true);
        return;
      }
      const session = await api.login(method, credentials);
      if (!mounted.current) {
        void api.logout(session.token).catch(() => undefined);
        return;
      }
      try {
        await onLoggedIn(session.token);
      } catch {
        void api.logout(session.token).catch(() => undefined);
        setError(T.sessionStorageError);
      }
    } catch (e) {
      setError(errorText(e, method));
      if (e instanceof ApiError) return e.code;
    } finally {
      signingIn.current = false;
      setBusy(false);
    }
  };

  const social = (method: 'google' | 'apple' | 'wechat') => run(method, () => {
    controller.current = new AbortController();
    return credentialsFor(method, controller.current.signal);
  });
  const locked = busy || smsPending;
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
        <PhoneLogin busy={busy} onSending={setSmsPending} onSubmit={(phone, code) => run('phone', async () => ({ phone, code }))} onError={(message) => { setCancelled(false); setError(message); }} />
      )}
      {cancelled && !error && <Text accessibilityLiveRegion="polite" style={formStyles.hint}>{T.login.cancelled}</Text>}
      {error && <Text accessibilityRole="alert" style={formStyles.error}>{error}</Text>}
      {busy && (
        <View style={styles.pending}>
          <ActivityIndicator color={colors.selected} />
          <Text accessibilityLiveRegion="polite" style={formStyles.label}>{T.signingIn}</Text>
        </View>
      )}
      {methods.includes('wechat') && <Btn label={T.login.wechat} disabled={locked} onPress={() => social('wechat')} />}
      {methods.includes('apple') && !locked && (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
          cornerRadius={13}
          style={styles.appleButton}
          onPress={() => social('apple')}
        />
      )}
      {methods.includes('google') && <Btn label={T.login.google} disabled={locked} onPress={() => social('google')} />}
      {methods.includes('guest') && (
        <Btn
          icon={UserRound}
          label={china ? T.login.guestTrial : T.login.guest}
          primary={!china}
          disabled={locked}
          onPress={() => run('guest', async () => ({ deviceId: await getDeviceId() }))}
        />
      )}
      <Text style={formStyles.hint}>{methods.some((m) => m !== 'guest') ? T.crossDevice : T.login.deviceOnly}</Text>
      <Btn icon={BookOpen} label={T.tutorial.fromLogin} disabled={locked} onPress={onOpenTutorial} />
      <LegalLinks />
    </EntryPage>
  );
}

export function PhoneLogin({ busy, linking, onSubmit, onError, onSending }: {
  busy: boolean;
  linking?: boolean;
  onSending?(sending: boolean): void;
  onSubmit(phone: string, code: string): Promise<string | undefined>;
  onError(message: string | null): void;
}) {
  const nextField = useRef<TextInput>(null);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [codeTouched, setCodeTouched] = useState(false);
  const number = mobileNumber(phone);
  const pending = useRef(false);
  const mounted = useRef(false);
  const [deadlines, setDeadlines] = useState<Record<string, { resend: number; expires?: number }>>({});
  const [now, setNow] = useState(Date.now);
  const deadline = number ? deadlines[number] : undefined;
  const cooldown = Math.max(0, Math.ceil(((deadline?.resend ?? 0) - now) / 1000));
  const expires = deadline?.expires;
  const expired = expires !== undefined && now >= expires;
  const ticking = cooldown > 0 || (expires !== undefined && !expired);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; onSending?.(false); };
  }, [onSending]);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  const send = async () => {
    if (!number || pending.current || busy || cooldown > 0) return;
    pending.current = true;
    setSending(true);
    onSending?.(true);
    onError(null);
    try {
      const result = await api.sendSmsCode(number);
      if (!mounted.current) return;
      const time = Date.now();
      setNow(time);
      setDeadlines((d) => ({ ...d, [number]: {
        resend: time + (result.retryAfterMs ?? 60_000), expires: time + (result.expiresInMs ?? 300_000),
      } }));
      setCode('');
      setCodeTouched(false);
      requestAnimationFrame(() => nextField.current?.focus());
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.code === 'rateLimited' && typeof e.body.retryAfterMs === 'number') {
        const time = Date.now();
        const resend = time + e.body.retryAfterMs;
        setNow(time);
        setDeadlines((d) => ({ ...d, [number]: { ...d[number], resend } }));
      }
      onError(errorText(e));
    } finally {
      pending.current = false;
      setSending(false);
      if (mounted.current) onSending?.(false);
    }
  };

  const ready = !busy && !sending && !expired && !!number && smsFormat(code);
  const submit = async () => {
    if (!ready || !number || pending.current) return;
    if (expires !== undefined && Date.now() >= expires) return setNow(Date.now());
    pending.current = true;
    try {
      const error = await onSubmit(number, code);
      if (!mounted.current || !error) return;
      if (['invalidCode', 'codeExpired', 'tooManyAttempts', 'identityInUse', 'providerInUse'].includes(error)) {
        setCode('');
        setCodeTouched(false);
        if (error !== 'invalidCode') setDeadlines((d) => ({ ...d, [number]: { resend: d[number]?.resend ?? 0 } }));
        else requestAnimationFrame(() => nextField.current?.focus());
      }
    } finally {
      pending.current = false;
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
            setNow(Date.now());
          }
          setPhone(next);
          onError(null);
        }}
      />
      {phoneTouched && !!phone && !number && <Text accessibilityRole="alert" style={formStyles.error}>{T.loginErrors.invalidPhone}</Text>}
      <Text style={formStyles.label}>{T.login.codePlaceholder}</Text>
      <View style={styles.codeRow}>
        <FormInput inputRef={nextField} returnKeyType="done" onSubmitEditing={submit}
          style={[styles.input, styles.code]} accessibilityLabel={T.login.codePlaceholder}
          value={code} onChangeText={(v) => { setCode(v.replace(/\D/g, '').slice(0, 6)); onError(null); }} editable={!busy && !sending && !expired}
          keyboardType="number-pad" autoComplete="one-time-code" onBlur={() => setCodeTouched(true)} maxLength={6}
        />
        <Btn label={sending ? T.sendingCode : cooldown > 0 ? T.login.resend(cooldown) : T.login.sendCode}
          disabled={busy || sending || cooldown > 0 || !number} onPress={send} />
      </View>
      {expired ? (
        <Text accessibilityRole="alert" style={formStyles.error}>{T.loginErrors.codeExpired}</Text>
      ) : codeTouched && !!code && !smsFormat(code) ? (
        <Text accessibilityRole="alert" style={formStyles.error}>{T.smsHint}</Text>
      ) : expires !== undefined ? (
        <Text style={formStyles.hint}>{T.smsSent(Math.ceil((expires - now) / 1000))}</Text>
      ) : null}
      <Btn label={linking ? T.login.bindPhone : T.login.submit} primary disabled={!ready} onPress={submit} />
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
