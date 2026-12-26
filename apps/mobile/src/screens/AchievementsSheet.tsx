/** 成就: milestones that unlock by playing and pay themselves, plus the login reward schedule (also automatic). */
import { colors, typography } from '../theme';
import type { AccountSummary, AchievementsStatus } from '@mahjong/protocol';
import { useEffect, useState } from 'react';
import { Check, LockKeyhole, Trophy } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { LoadFeedback } from '../components/LoadFeedback';
import { Btn } from '../components/ActionBar';
import { Sheet } from '../components/Sheet';
import { api } from '../net/api';
import { formatNumber, formatDate, T } from '../strings';

export function AchievementsSheet({ token, account, onAccount, onClose }: { token: string; account: AccountSummary; onAccount(a: AccountSummary): void; onClose(): void }) {
  const [status, setStatus] = useState<AchievementsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    api.achievements(token).then((data) => live && setStatus(data), () => live && setFailed(true));
    return () => { live = false; };
  }, [token, attempt]);

  // Earned achievements are paid automatically; this only covers one that somehow wasn't.
  const claim = async (id: string) => {
    setBusy(true);
    try {
      const r = await api.claimAchievement(token, id);
      setStatus(r.achievements);
      onAccount(r.account);
    } catch {
      setStatus(await api.achievements(token).catch(() => status));
    } finally {
      setBusy(false);
    }
  };

  const r = account.reward;
  const count = status?.achievements.filter((a) => a.unlockedAt !== null).length ?? 0;
  const total = status?.achievements.length ?? 0;
  return (
    <Sheet title={T.achievements.title} onClose={onClose} width={560}>
      {!status ? (
        <LoadFeedback failed={failed} onRetry={() => { setFailed(false); setAttempt(attempt + 1); }} />
      ) : (
        <>
          <View style={styles.summary}>
            <View style={styles.heading}>
              <Trophy color={colors.highlight} size={21} />
              <Text style={styles.label}>{T.unlocked}</Text>
              <Text style={styles.count}>{count} / {total}</Text>
            </View>
            <View style={styles.track}>
              <View style={[styles.progress, { width: `${total ? count / total * 100 : 0}%` }]} />
            </View>
          </View>
          <Text style={styles.intro}>{T.achievements.intro}</Text>
          <Text style={styles.section}>{T.achievements.loginTitle}</Text>
          <View style={styles.days}>
            {r.cycle.map((amount, i) => (
              <View key={i} style={[styles.day, i === r.dayIndex && styles.dayNext, i < r.dayIndex && styles.dayDone]}>
                <Text style={styles.dayLabel}>{T.rewardDay(i + 1)}</Text>
                <Text style={styles.dayAmount}>{formatNumber(amount)}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.section}>{T.achievements.listTitle}</Text>
          {status.achievements.map((a) => {
            const earned = a.unlockedAt !== null;
            return (
              <View key={a.id} style={[styles.row, !earned && styles.locked]}>
                <View style={[styles.icon, earned && styles.gold]}>
                  {earned ? <Trophy color="#784d09" size={18} /> : <LockKeyhole color="#566761" size={16} />}
                </View>
                <View style={styles.text}>
                  <Text style={styles.name}>{T.achievements.names[a.id]}</Text>
                  <Text style={styles.detail}>
                    {a.unlockedAt !== null ? formatDate(a.unlockedAt) : T.achievements.locked} · 🪙 {formatNumber(a.reward)}
                  </Text>
                </View>
                {earned && a.claimed ? (
                  <View style={styles.heading}>
                    <Check size={15} color="#22614a" />
                    <Text style={styles.paid}>{T.achievements.paid}</Text>
                  </View>
                ) : earned ? (
                  <Btn label={T.achievements.claim(a.reward)} primary disabled={busy} onPress={() => claim(a.id)} />
                ) : null}
              </View>
            );
          })}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  summary: { backgroundColor: colors.pine, borderRadius: 14, padding: 13, gap: 10 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  label: { flex: 1, color: colors.light, fontWeight: '800', marginLeft: 4 },
  count: { color: colors.highlight, fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
  track: { height: 6, backgroundColor: '#416b5b', borderRadius: 3 },
  progress: { height: 6, backgroundColor: colors.highlight, borderRadius: 3 },
  intro: { ...typography.hint, color: colors.muted },
  section: { ...typography.section, color: colors.ink, marginTop: 4 },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  day: { flexGrow: 1, paddingHorizontal: 6, gap: 4, paddingVertical: 8, borderRadius: 10, backgroundColor: colors.soft, alignItems: 'center' },
  dayNext: { backgroundColor: colors.highlight },
  dayDone: { backgroundColor: '#dcefe4' },
  dayLabel: { fontSize: 12, color: colors.body },
  dayAmount: { fontVariant: ['tabular-nums'], fontWeight: '800', color: colors.ink, fontSize: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, backgroundColor: '#fff1cd', borderRadius: 10, paddingVertical: 6, paddingHorizontal: 10 },
  locked: { backgroundColor: colors.soft },
  icon: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#dde4de', alignItems: 'center', justifyContent: 'center' },
  gold: { backgroundColor: colors.highlight },
  text: { flexGrow: 1, flexBasis: 105, gap: 3 },
  name: { fontWeight: '800', color: colors.ink },
  detail: { ...typography.hint, color: colors.muted },
  paid: { color: '#2e7d32', fontWeight: '800' },
});
