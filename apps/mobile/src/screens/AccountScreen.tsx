/** Profile, banter setting, account linking, coin history, logout and deletion (PRD §19–§20). */
import type { AccountSummary, BanterLevel, LoginMethod, ServerInfo } from '@mahjong/protocol';
import { Coins } from 'lucide-react-native';
import { LoadFeedback } from '../components/LoadFeedback';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { AboutSheet } from './AboutSheet';
import { LanguagePicker } from '../components/LanguagePicker';
import { updateSoundSettings, useSoundSettings } from '../audio/sound';
import { BanterPicker } from '../components/Chat';
import { formStyles, Sheet } from '../components/Sheet';
import { api, ApiError, type LedgerEntry } from '../net/api';
import { formatDateTime, T } from '../strings';
import { credentialsFor, errorText, PhoneLogin } from './LoginScreen';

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
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (tab !== 'history') return;
    let live = true;
    api.ledger(token).then((r) => {
      if (!live) return;
      setLedger(r.entries);
      setFailed(false);
    }, () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [token, account.balance, tab, attempt]);

  const patch = async (p: Parameters<typeof api.updateProfile>[1]) => {
    setMessage(null);
    try {
      onAccount((await api.updateProfile(token, p)).account);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'nicknameRejected' ? T.loginErrors.nicknameRejected : errorText(e));
    }
  };

  const link = async (method: LoginMethod, credentials: Record<string, unknown> | null) => {
    if (!credentials) return;
    setMessage(null);
    try {
      onAccount((await api.link(token, method, credentials)).account);
      setLinkingPhone(false);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'identityInUse' ? T.linkConflict : errorText(e));
    }
  };

  const sound = useSoundSettings();
  const [aboutOpen, setAboutOpen] = useState(false);
  if (aboutOpen) return <AboutSheet china={info.region === 'china'} onClose={() => setAboutOpen(false)} />;
  const linkable = info.loginMethods.filter((m): m is Exclude<LoginMethod, 'guest'> => m !== 'guest' && !account.providers.includes(m));

  if (confirmDelete) {
    return (
      <Sheet title={T.deleteConfirmTitle} onClose={() => setConfirmDelete(false)} width={400}>
        <Text style={formStyles.label}>{T.deleteConfirmBody}</Text>
        <View style={formStyles.row}>
          <Btn label={T.cancel} onPress={() => setConfirmDelete(false)} />
          <Btn
            label={T.deleteAccount}
            danger
            onPress={async () => {
              await api.deleteAccount(token).catch(() => undefined);
              onLogout();
            }}
          />
        </View>
      </Sheet>
    );
  }

  return (
    <Sheet title={T.account} onClose={onClose} width={620}>
      <View style={styles.profile}>
        <Text style={styles.portrait}>{account.avatar}</Text>
        <View style={styles.entry}>
          <Text style={styles.name}>{account.nickname}</Text>
          <Text style={styles.rank}>{T.rank.label(T.rank.tiers[account.rank.tier], account.rank.points)}</Text>
        </View>
        <View style={styles.balance}>
          <Coins size={16} color="#ffe082" />
          <Text style={styles.coins}>{account.balance.toLocaleString()}</Text>
        </View>
      </View>
      <View style={styles.tabs}>
        {(['profile', 'signInMethods', 'history'] as const).map((key) => (
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}
            style={[styles.tab, tab === key && styles.selected]}
            onPress={() => {
              if (key === tab) return;
              setTab(key);
              setMessage(null);
              setLinkingPhone(false);
              setFailed(false);
              setLedger(null);
            }}>
            <Text style={[styles.tabText, tab === key && styles.active]}>{T[key]}</Text>
          </Pressable>
        ))}
      </View>
      {message && <Text accessibilityRole="alert" style={formStyles.error}>{message}</Text>}
      {tab === 'profile' ? (
        <>
          <View style={formStyles.row}>
            <Text style={formStyles.label}>{T.nickname}</Text>
            <TextInput accessibilityLabel={T.nickname} style={[formStyles.input, styles.input]} value={nickname} onChangeText={setNickname} maxLength={12} />
            <Btn label={T.save} disabled={!nickname.trim() || nickname.trim() === account.nickname} primary onPress={() => patch({ nickname: nickname.trim() })} />
          </View>
          <Text style={styles.section}>{T.avatar}</Text>
          <View style={formStyles.row}>
            {info.avatars.map((a) => (
              <Pressable key={a} accessibilityRole="button" accessibilityState={{ selected: a === account.avatar }}
                accessibilityLabel={`${T.avatar} ${a}`} onPress={() => patch({ avatar: a })} style={[styles.avatar, a === account.avatar && styles.avatarOn]}>
                <Text style={styles.avatarText}>{a}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.section}>{T.preferences}</Text>
          <View style={styles.banter}>
            <BanterPicker level={account.banterLevel} onChange={onBanter} />
          </View>
          <View style={formStyles.row}>
            <Text style={formStyles.label}>{T.sound.title}</Text>
            <Btn label={`${T.sound.effects}${T.colon}${sound.effects ? T.sound.on : T.sound.off}`} primary={sound.effects} onPress={() => updateSoundSettings({ effects: !sound.effects })} />
            <Btn label={`${T.sound.music}${T.colon}${sound.music ? T.sound.on : T.sound.off}`} primary={sound.music} onPress={() => updateSoundSettings({ music: !sound.music })} />
          </View>
          {info.region !== 'china' && <LanguagePicker />}
          <Btn label={T.about.title} onPress={() => setAboutOpen(true)} />
        </>
      ) : tab === 'signInMethods' ? (
        <>
          <View style={formStyles.row}>
            <Text style={styles.section}>{account.isGuest ? T.signInMethods : T.linked}</Text>
            {account.providers.map((p) => (
              <Text key={p} style={styles.chip}>
                {T.methodNames[p]}
              </Text>
            ))}
          </View>
          {account.isGuest && <Text style={formStyles.hint}>{T.linkHint}</Text>}
          {linkable.length > 0 && (
            <View style={formStyles.row}>
              {linkable.map((m) => (
                <Btn
                  key={m}
                  label={`${T.link} ${T.methodNames[m]}`}
                  onPress={() =>
                    m === 'phone' ? setLinkingPhone(true) : credentialsFor(m).then((c) => link(m, c), (e) => setMessage(errorText(e)))
                  }
                />
              ))}
            </View>
          )}
          {linkingPhone && <PhoneLogin busy={false} onSubmit={(phone, code) => link('phone', { phone, code })} onError={setMessage} />}
          <View style={styles.actions}>
            <Btn label={T.logout} onPress={onLogout} />
            <Btn label={T.deleteAccount} danger onPress={() => setConfirmDelete(true)} />
          </View>
        </>
      ) : (
        <View style={styles.ledger}>
          {failed || !ledger ? (
            <LoadFeedback failed={failed} onRetry={() => { setFailed(false); setAttempt(attempt + 1); }} />
          ) : ledger.length === 0 ? (
            <Text style={formStyles.hint}>{T.noEntries}</Text>
          ) : ledger.slice(0, 20).map((e) => (
            <View key={e.id} style={styles.ledgerRow}>
              <View style={styles.entry}>
                <Text style={styles.ledgerType}>{T.ledgerTypes[e.type] ?? e.type}</Text>
                <Text style={styles.ledgerTime}>{formatDateTime(e.createdAt)}</Text>
              </View>
              <View style={styles.amounts}>
                <Text style={[styles.ledgerAmount, e.amount >= 0 ? styles.plus : styles.minus]}>
                  {e.amount > 0 ? '+' : ''}{e.amount.toLocaleString()}
                </Text>
                <Text style={styles.ledgerBalance}>{T.balanceLabel} {e.balanceAfter.toLocaleString()}</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12, borderRadius: 14, backgroundColor: '#123e32' },
  portrait: { fontSize: 28, backgroundColor: '#fff8e1', borderRadius: 20, overflow: 'hidden', width: 40, lineHeight: 40, textAlign: 'center' },
  name: { color: '#fffaf0', fontSize: 17, fontWeight: '900' },
  rank: { color: '#d2ebdb', fontSize: 12 },
  balance: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  coins: { fontWeight: '900', color: '#ffe082', fontSize: 16 },
  tabs: { flexDirection: 'row', padding: 3, backgroundColor: '#e5ebe3', borderRadius: 12 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 42, paddingHorizontal: 4, borderRadius: 10 },
  tabText: { fontSize: 13, textAlign: 'center', color: '#315446', fontWeight: '800' },
  selected: { backgroundColor: '#1b5947' },
  active: { color: '#fff' },
  section: { fontWeight: '800', color: '#285544', marginTop: 4 },
  input: { flex: 1, minWidth: 85 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', borderTopWidth: 1, borderColor: '#dfdcd1', paddingTop: 14 },
  avatar: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: '#eeefe9' },
  avatarOn: { backgroundColor: '#ffe082' },
  avatarText: { fontSize: 24 },
  banter: { backgroundColor: '#1f6b47', borderRadius: 12, padding: 8 },
  chip: { backgroundColor: '#e0f2f1', color: '#004d40', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  ledger: { gap: 2 },
  ledgerRow: { flexDirection: 'row', gap: 6, alignItems: 'center', borderBottomWidth: 1, borderColor: '#e2dfd5', paddingVertical: 9, flexWrap: 'wrap' },
  entry: { flexGrow: 1, flexBasis: 95, gap: 3 },
  amounts: { alignItems: 'flex-end', gap: 3 },
  ledgerType: { color: '#243d32', fontWeight: '700' },
  ledgerAmount: { fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  ledgerBalance: { color: '#52645c', fontSize: 12, fontVariant: ['tabular-nums'] },
  ledgerTime: { color: '#52645c', fontSize: 12 },
  plus: { color: '#2e7d32' },
  minus: { color: '#c62828' },
});
