/** Profile, banter setting, account linking, coin history, logout and deletion (PRD §19–§20). */
import { colors, typography, switchColors } from '../theme';
import type { AccountSummary, BanterLevel, LoginMethod, ServerInfo } from '@mahjong/protocol';
import { Coins } from 'lucide-react-native';
import { LoadFeedback } from '../components/LoadFeedback';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { clearLobbyPreferences } from '../settings';
import { FormInput } from '../components/FormScroll';
import { Btn } from '../components/ActionBar';
import { AboutSheet } from './AboutSheet';
import { Choices } from '../components/Choices';
import { LanguagePicker } from '../components/LanguagePicker';
import { updateSoundSettings, useSoundSettings } from '../audio/sound';
import { BanterPicker } from '../components/Chat';
import { formStyles, Sheet } from '../components/Sheet';
import { api, ApiError, type LedgerEntry } from '../net/api';
import { formatDelta, formatNumber, formatDateTime, T } from '../strings';
import { credentialsFor, useLoginMethods } from '../auth/social';
import { errorText, PhoneLogin } from './LoginScreen';

function ledgerDetail({ type, meta, amount, ref }: LedgerEntry): string {
  if (type === 'achievementReward') {
    const name = T.achievements.names[ref ?? meta?.achievement ?? ''];
    return [name, meta?.source === 'history' && T.achievements.backfill].filter(Boolean).join(' · ');
  }
  if (!meta) return '';
  if (type === 'loginReward' && meta.cycleDay) return T.rewardDay(meta.cycleDay);
  if (type !== 'handSettlement' || meta.handIndex === undefined || meta.points === undefined) return '';
  const capped = meta.stake && amount > meta.points * meta.stake.multiplier;
  return [T.record.handOf(meta.handIndex), T.scoreDelta(meta.points), capped && T.lossCapped].filter(Boolean).join(' · ');
}

interface Props {
  initialTab: 'profile' | 'signInMethods';
  info: ServerInfo;
  token: string;
  account: AccountSummary;
  onAccount(account: AccountSummary): void;
  onBanter(level: BanterLevel): void;
  onLogout(): void;
  onClose(): void;
}

export function AccountScreen({ initialTab, info, token, account, onAccount, onBanter, onLogout, onClose }: Props) {
  const [tab, setTab] = useState<Props['initialTab'] | 'history'>(initialTab);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [nickname, setNickname] = useState(account.nickname);
  const [message, setMessage] = useState<string | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [linkingPhone, setLinkingPhone] = useState(false);
  const [exit, setExit] = useState<'logout' | 'switchAccount' | null>(null);
  const [busy, setBusy] = useState(false);
  const [smsPending, setSmsPending] = useState(false);
  const available = useLoginMethods(info.loginMethods);
  const authorization = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; authorization.current?.abort(); };
  }, []);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (tab !== 'history') return;
    let live = true;
    api.ledger(token).then((r) => {
      if (!live) return;
      setLedger(r.entries);
      const latest = r.entries[0];
      if (latest && latest.id > (account.ledgerId ?? 0)) {
        onAccount({ ...account, ledgerId: latest.id, balance: latest.balanceAfter });
      }
      setFailed(false);
    }, () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [token, account, onAccount, tab, attempt]);

  const patch = async (p: Parameters<typeof api.updateProfile>[1]) => {
    setMessage(null);
    try {
      onAccount((await api.updateProfile(token, p)).account);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'nicknameRejected' ? T.loginErrors.nicknameRejected : errorText(e));
    }
  };

  const link = async (method: Exclude<LoginMethod, 'guest'>, phone?: { phone: string; code: string }) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      setNotice(null);
      authorization.current = new AbortController();
      const credentials = method === 'phone' ? phone : await credentialsFor(method, authorization.current.signal);
      if (!mounted.current) return;
      if (!credentials) {
        setNotice(T.login.cancelled);
        return;
      }
      const result = await api.link(token, method, credentials);
      onAccount(result.account);
      setNotice(T.login.bound(T.methodNames[method]));
      setLinkingPhone(false);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'identityInUse' ? T.linkConflict
        : e instanceof ApiError && e.code === 'providerInUse' ? T.providerInUse : errorText(e, method));
      if (e instanceof ApiError) return e.code;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const sound = useSoundSettings();
  const [aboutOpen, setAboutOpen] = useState(false);
  if (aboutOpen) return <AboutSheet china={info.region === 'china'} onClose={() => setAboutOpen(false)} />;
  const linkable = available.filter((m): m is Exclude<LoginMethod, 'guest'> => m !== 'guest' && !account.providers.includes(m));

  const methods = account.providers.filter((p) => account.isGuest || p !== 'guest');
  const identity = `${account.nickname} · ID ${account.playerId.slice(-8)}`;
  if (exit) {
    return (
      <Sheet title={T[exit]} onClose={() => setExit(null)} width={420}>
        <Text style={formStyles.label}>{identity}</Text>
        <Text style={formStyles.hint}>{account.isGuest ? T.guestSignOut : T.signOutHint}</Text>
        <Btn label={T.returnLogin} onPress={onLogout} />
        <Btn label={T.cancel} primary onPress={() => setExit(null)} />
      </Sheet>
    );
  }

  if (confirmDelete) {
    return (
      <Sheet title={T.deleteConfirmTitle} onClose={busy ? undefined : () => setConfirmDelete(false)} width={400}>
        <Text style={formStyles.label}>{identity}</Text>
        {message && <Text accessibilityRole="alert" style={formStyles.error}>{message}</Text>}
        <Text style={formStyles.label}>{T.deleteConfirmBody}</Text>
        <View style={formStyles.row}>
          <Btn label={T.cancel} disabled={busy} onPress={() => setConfirmDelete(false)} />
          <Btn
            label={T.deleteAccount}
            danger disabled={busy}
            onPress={async () => {
              if (pending.current) return;
              pending.current = true;
              setBusy(true);
              try {
                await api.deleteAccount(token);
                clearLobbyPreferences(account.playerId);
                onLogout();
              } catch (e) {
                setMessage(errorText(e));
              } finally {
                pending.current = false;
                setBusy(false);
              }
            }}
          />
        </View>
      </Sheet>
    );
  }

  return (
    <Sheet title={T.account} contentKey={tab} onClose={onClose} width={620}>
      <View style={styles.profile}>
        <Text allowFontScaling={false} style={styles.portrait}>{account.avatar}</Text>
        <View style={styles.entry}>
          <Text style={styles.name}>{account.nickname}</Text>
          <Text style={styles.rank}>{T.rank.label(T.rank.tiers[account.rank.tier], account.rank.points)}</Text>
          <Text style={styles.rank}>{account.rank.nextAt == null ? T.highestRank : T.rank.toNext(account.rank.nextAt - account.rank.points)}</Text>
        </View>
        <View style={styles.balance}>
          <Coins size={16} color={colors.highlight} />
          <Text style={styles.coins}>{formatNumber(account.balance)}</Text>
        </View>
      </View>
      <Choices role="tab" options={['profile', 'signInMethods', 'history'] as const} value={tab}
        label={key => T[key]} onChange={key => {
          if (key === tab || busy || smsPending) return;
          setNotice(null);
          setTab(key);
          setMessage(null);
          setLinkingPhone(false);
          setFailed(false);
          setLedger(null);
        }} />
      {tab !== 'signInMethods' && message && <Text accessibilityRole="alert" style={formStyles.error}>{message}</Text>}
      {tab === 'profile' ? (
        <>
          <Text style={formStyles.hint}>{T.rank.note}</Text>
          <View style={formStyles.row}>
            <Text style={formStyles.label}>{T.nickname}</Text>
            <FormInput returnKeyType="done" accessibilityLabel={T.nickname} style={[formStyles.input, styles.input]} value={nickname} onChangeText={setNickname} maxLength={12} />
            <Btn label={T.save} disabled={!nickname.trim() || nickname.trim() === account.nickname} primary onPress={() => patch({ nickname: nickname.trim() })} />
          </View>
          <Text style={styles.section}>{T.avatar}</Text>
          <View style={formStyles.row}>
            {info.avatars.map((a) => (
              <Pressable key={a} accessibilityRole="button" accessibilityState={{ selected: a === account.avatar }}
                accessibilityLabel={`${T.avatar} ${a}`} onPress={() => patch({ avatar: a })} style={[styles.avatar, a === account.avatar && styles.avatarOn]}>
                <Text allowFontScaling={false} style={styles.avatarText}>{a}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.section}>{T.preferences}</Text>
          <BanterPicker level={account.banterLevel} onChange={onBanter} />
          <View style={formStyles.row}>
            {(['muted', 'effects', 'music', 'haptics'] as const).map(key => (
              <View key={key} style={styles.sound}>
                <Text style={[formStyles.label, formStyles.switchLabel]}>{T.sound[key]}</Text>
                <Switch {...switchColors} accessibilityLabel={T.sound[key]} value={sound[key]}
                  onValueChange={value => updateSoundSettings({ [key]: value })} />
              </View>
            ))}
          </View>
          {info.region !== 'china' && <LanguagePicker />}
          <Btn label={T.about.title} onPress={() => setAboutOpen(true)} />
        </>
      ) : tab === 'signInMethods' ? (
        <>
          <View style={formStyles.row}>
            <Text style={styles.section}>{account.isGuest ? T.signInMethods : T.linked}</Text>
            {methods.map((p) => (
              <Text key={p} style={styles.chip}>
                {T.methodNames[p]}
              </Text>
            ))}
          </View>
          <Text style={formStyles.label}>ID {account.playerId.slice(-8)}</Text>
          <Text style={formStyles.hint}>{account.isGuest ? (linkable.length ? T.linkHint : T.login.deviceOnly) : T.linkedHint}</Text>
          {busy && <Text accessibilityLiveRegion="polite" style={formStyles.label}>{T.login.linking}</Text>}
          {notice && !message && <Text accessibilityLiveRegion="polite" style={formStyles.label}>{notice}</Text>}
          {linkable.length > 0 && (
            <View style={formStyles.row}>
              {linkable.filter((m) => !linkingPhone || !linkable.includes('phone') || m === 'phone').map((m) => (
                <Btn
                  key={m}
                  label={m === 'phone' && linkingPhone ? T.cancel : `${T.link} ${T.methodNames[m]}`}
                  disabled={busy || smsPending}
                  onPress={() => { setNotice(null); setMessage(null); if (m === 'phone') setLinkingPhone(!linkingPhone); else void link(m); }}
                />
              ))}
            </View>
          )}
          {linkingPhone && linkable.includes('phone') && <PhoneLogin linking onSending={setSmsPending} busy={busy} onSubmit={(phone, code) => link('phone', { phone, code })} onError={(message) => { setNotice(null); setMessage(message); }} />}
          {message && <Text accessibilityRole="alert" style={formStyles.error}>{message}</Text>}
          <View style={styles.actions}>
            <Btn label={T.switchAccount} disabled={busy || smsPending} onPress={() => setExit('switchAccount')} />
            <Btn label={T.logout} disabled={busy || smsPending} onPress={() => setExit('logout')} />
            <Btn label={T.deleteAccount} danger disabled={busy || smsPending} onPress={() => { setMessage(null); setConfirmDelete(true); }} />
          </View>
        </>
      ) : (
        <View style={styles.ledger}>
          {!!ledger?.length && !failed && <Text style={styles.section}>{T.latestEntries(ledger.length)}</Text>}
          {failed || !ledger ? (
            <LoadFeedback failed={failed} onRetry={() => { setFailed(false); setAttempt(attempt + 1); }} />
          ) : ledger.length === 0 ? (
            <Text style={formStyles.hint}>{T.noEntries}</Text>
          ) : ledger.map((e) => (
            <View key={e.id} accessible style={styles.ledgerRow}>
              <View style={styles.entry}>
                <Text style={styles.ledgerType}>{T.ledgerTypes[e.type] ?? e.type}</Text>
                {!!ledgerDetail(e) && <Text style={styles.ledgerTime}>{ledgerDetail(e)}</Text>}
                <Text style={styles.ledgerTime}>{formatDateTime(e.createdAt)}</Text>
              </View>
              <View style={styles.amounts}>
                <Text style={[styles.ledgerAmount, e.amount >= 0 ? styles.plus : styles.minus]}>
                  {formatDelta(e.amount)}
                </Text>
                <Text style={styles.ledgerBalance}>{T.balanceLabel} {formatNumber(e.balanceAfter)}</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12, borderRadius: 14, backgroundColor: colors.pine },
  portrait: { fontSize: 28, backgroundColor: colors.light, borderRadius: 20, overflow: 'hidden', width: 40, lineHeight: 40, textAlign: 'center' },
  name: { color: colors.light, fontSize: 17, fontWeight: '900' },
  rank: { color: '#d2ebdb', fontSize: 12 },
  balance: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  coins: { fontWeight: '900', color: colors.highlight, fontSize: 16 },
  sound: { flexGrow: 1, flexBasis: 120, gap: 4, paddingHorizontal: 10, backgroundColor: colors.soft, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  section: { ...typography.section, color: colors.ink, marginTop: 4 },
  input: { flexGrow: 1, flexBasis: 178, minWidth: 120 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', borderTopWidth: 1, borderColor: '#dfdcd1', paddingTop: 14 },
  avatar: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: colors.soft },
  avatarOn: { backgroundColor: colors.highlight },
  avatarText: { fontSize: 24 },
  chip: { backgroundColor: '#e0f2f1', color: '#004d40', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  ledger: { gap: 2 },
  ledgerRow: { flexDirection: 'row', gap: 6, alignItems: 'center', borderBottomWidth: 1, borderColor: '#e2dfd5', paddingVertical: 9, flexWrap: 'wrap' },
  entry: { flexGrow: 1, flexBasis: 122, gap: 3 },
  amounts: { alignItems: 'flex-end', gap: 3 },
  ledgerType: { color: colors.ink, fontWeight: '700' },
  ledgerAmount: { fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  ledgerBalance: { color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] },
  ledgerTime: { color: colors.muted, fontSize: 12 },
  plus: { color: '#2e7d32' },
  minus: { color: colors.danger },
});
