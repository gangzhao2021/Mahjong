/** 成就: milestones that unlock by playing and pay themselves, plus the login reward schedule (also automatic). */
import { colors, typography } from '../theme';
import type { AccountSummary, AchievementsStatus } from '@mahjong/protocol';
import { useEffect, useRef, useState } from 'react';
import { Check, LockKeyhole, Trophy } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { LoadFeedback } from '../components/LoadFeedback';
import { Btn } from '../components/ActionBar';
import { Sheet } from '../components/Sheet';
import { api } from '../net/api';
import { formatNumber, formatDate, T } from '../strings';

export function AchievementsSheet({ token, account, onAccount, onClose }: { token: string; account: AccountSummary; onAccount(a: AccountSummary): void; onClose(): void }) {
  const [status, setStatus] = useState<AchievementsStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const claiming = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (busy) return;
    let live = true;
    Promise.all([api.achievements(token), api.account(token)]).then(([data, { account: fresh }]) => {
      if (!live) return;
      setStatus(data);
      setFailed(false);
      onAccount(fresh);
    }, () => live && setFailed(true));
    return () => { live = false; };
  }, [token, attempt, account.ledgerId, onAccount, busy]);

  // A timeout may follow a successful payment. Reconcile both endpoints before offering a retry.
  const claim = async (id: string) => {
    if (claiming.current) return;
    claiming.current = true;
    setBusy(id);
    setUnconfirmed(null);
    try {
      if (id === 'login') {
        const response = await api.claimReward(token);
        if (mounted.current) onAccount(response.account);
      } else {
        const response = await api.claimAchievement(token, id);
        if (!mounted.current) return;
        setStatus(response.achievements);
        onAccount(response.account);
      }
    } catch {
      setStatus(null);
      setUnconfirmed(id);
      setAttempt((previous) => previous + 1);
    } finally {
      claiming.current = false;
      setBusy(null);
    }
  };

  const r = account.reward;
  const today = r.claimable || r.paidToday === null ? -1 : (r.dayIndex + r.cycle.length - 1) % r.cycle.length;
  const claimFailed = unconfirmed === 'login' ? r.claimable : status?.achievements.some((a) => a.id === unconfirmed && !a.claimed);
  const count = status?.achievements.filter((a) => a.unlockedAt !== null).length ?? 0;
  const total = status?.achievements.length ?? 0;
  return (
    <Sheet title={T.achievements.title} onClose={onClose} width={560}>
      {failed || !status ? (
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
          {claimFailed && <Text accessibilityRole="alert" style={styles.error}>{T.achievements.claimFailed}</Text>}
          <Text style={styles.section}>{T.achievements.loginTitle}</Text>
          <View style={styles.days}>
            {r.cycle.map((amount, i) => (
              <View key={i} style={[styles.day, (i < r.dayIndex || i <= today) && styles.dayDone, i === today && styles.dayNext]}>
                <Text style={styles.dayLabel}>{T.rewardDay(i + 1)}</Text>
                <Text style={styles.dayAmount}>{formatNumber(i === today ? r.paidToday ?? amount : amount)}</Text>
                {i === today && <Check size={15} color={colors.ink} />}
              </View>
            ))}
          </View>
          {r.claimable ? (
            <Btn label={busy === 'login' ? T.loading : T.achievements.claim(r.nextAmount)} primary disabled={!!busy} onPress={() => claim('login')} />
          ) : r.paidToday === null ? (
            <Text style={styles.error}>{T.achievements.check}</Text>
          ) : (
            <Text style={styles.paid}>{T.achievements.today} +{formatNumber(r.paidToday ?? r.cycle[today])} · {T.achievements.next} +{formatNumber(r.nextAmount)}</Text>
          )}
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
                  {a.paidAt !== undefined && a.unlockedAt !== null && formatDate(a.paidAt) !== formatDate(a.unlockedAt) && (
                    <Text style={styles.detail}>{T.achievements.paidOn(formatDate(a.paidAt))}</Text>
                  )}
                </View>
                {a.needsReview ? (
                  <Text style={styles.error}>{T.achievements.check}</Text>
                ) : earned && a.claimed ? (
                  <View style={styles.heading}>
                    <Check size={15} color="#22614a" />
                    <Text style={styles.paid}>{a.backfilled ? T.achievements.backfill : T.achievements.paid}</Text>
                  </View>
                ) : earned ? (
                  <Btn label={busy === a.id ? T.loading : T.achievements.claim(a.reward)} primary disabled={!!busy} onPress={() => claim(a.id)} />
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
  error: { color: colors.danger },
  paid: { color: '#2e7d32', fontWeight: '800' },
});
