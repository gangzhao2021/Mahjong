/** Stats, recent hands, and a move-by-move replay of any of them with every hand face up. */
import { colors, typography, screenInsets, pressed as pressFeedback } from '../theme';
import { rankOf, suitOf, verifyDeal, type Action, type Seat, type Tile as TileKind } from '@mahjong/engine';
import type { CharacterRelation, HandHistoryEntry, PlayerStats } from '@mahjong/protocol';
import { ChevronLeft, ChevronRight, History, Pause, Play, SkipBack, SkipForward, Users } from 'lucide-react-native';
import { LoadFeedback } from '../components/LoadFeedback';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useViewport } from '../components/useViewport';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { Felt } from '../components/Felt';
import { Melds } from '../components/TableParts';
import { Tile } from '../components/Tile';
import { useBackPress } from '../components/useBackPress';
import { prepareReplay } from '../game/replay';
import { scheduleReview, type ReviewNote } from '../game/review';
import { api } from '../net/api';
import { formatDelta, formatNumber, formatDateTime, getLocale, SUIT_NAMES, T } from '../strings';

export function HistoryScreen({ handsPlayed, token, onClose }: { handsPlayed?: number; token: string; onClose(): void }) {
  const { width, height } = useViewport();
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [hands, setHands] = useState<HandHistoryEntry[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showPlayers, setShowPlayers] = useState(false);
  const [opening, setOpening] = useState<HandHistoryEntry | null>(null);
  const [retryHand, setRetryHand] = useState<HandHistoryEntry | null>(null);
  const [failed, setFailed] = useState(false);
  const [replay, setReplay] = useState<ReturnType<typeof prepareReplay> | null>(null);
  const [relations, setRelations] = useState<CharacterRelation[]>([]);

  useEffect(() => {
    let live = true;
    Promise.all([api.stats(token), api.history(token), api.relationships(token).catch(() => ({ relations: [] }))])
      .then(([s, h, r]) => {
        if (!live) return;
        setStats(s);
        setHands(h.hands);
        setRelations(r.relations);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [token, attempt, handsPlayed]);

  if (replay) return <ReplayView {...replay} onClose={() => setReplay(null)} />;

  const outcome = (h: HandHistoryEntry) => {
    if (h.seatUnknown) return T.record.unknownSeat;
    if (!h.myWin) return h.reason === 'wallExhausted' ? T.wallExhausted : T.noWin;
    if (h.winCount && h.winCount > 1) return T.record.wins(h.winCount, h.myWin.fan);
    return T.record.won(h.myWin.fan, h.myWin.selfDraw);
  };

  const open = (h: HandHistoryEntry) => {
    setRetryHand(null);
    setOpening(h);
    api.replay(token, h.gameId, h.handIndex)
      .then(data => setReplay(prepareReplay(h, data)))
      .catch(() => setRetryHand(h))
      .finally(() => setOpening(null));
  };

  return (
    <Felt style={screenInsets(width, height)}>
      <View style={styles.header}>
        <Btn icon={ChevronLeft} iconOnly label={T.record.back} onPress={onClose} />
        <Text accessibilityRole="header" style={styles.title}>{T.record.title}</Text>
      </View>
      {!stats || !hands ? (
        <LoadFeedback dark failed={failed} onRetry={() => { setFailed(false); setAttempt(attempt + 1); }} />
      ) : (
        <ScrollView contentContainerStyle={styles.body}>
          <Stats stats={stats} />
          <View style={styles.tabs}>
            <Text style={styles.section}>{showPlayers ? T.record.regularsHint : hands.length ? T.record.recent : T.record.hands}</Text>
            {relations.length > 0 && (
              <Btn icon={showPlayers ? History : Users} label={showPlayers ? T.record.entry : T.record.regulars}
                onPress={() => setShowPlayers(!showPlayers)} />
            )}
          </View>
          {showPlayers ? (
            <View style={styles.regulars}>
              {relations.map((r) => (
                <Regular key={r.characterId} r={r} />
              ))}
            </View>
          ) : !hands.length ? (
            <Text style={styles.empty}>{T.record.empty}</Text>
          ) : hands.map((h) => {
            const delta = h.deltas[h.mySeat];
            return (
              <View key={`${h.gameId}-${h.handIndex}`}>
                <Pressable disabled={!!opening} onPress={() => open(h)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button">
                  <View style={styles.summary}>
                    <Text style={styles.hand}>
                      {T.record.handOf(h.handIndex)} · {outcome(h)}
                    </Text>
                    <Text style={styles.when}>{formatDateTime(h.endedAt)}</Text>
                    {!h.seatUnknown && h.coins !== undefined && <Text style={styles.when}>{T.handCoins(h.coins)}</Text>}
                  </View>
                  {!h.seatUnknown && <View>
                    <Text style={[styles.delta, delta > 0 ? styles.plus : delta < 0 ? styles.minus : null]}>{formatDelta(delta)}</Text>
                    <Text style={styles.when}>{T.record.points}</Text>
                  </View>}
                  {opening === h ? <ActivityIndicator color={colors.highlight} /> : <ChevronRight size={18} color={colors.subtle} />}
                </Pressable>
                {retryHand === h && <LoadFeedback dark failed onRetry={() => open(h)} />}
              </View>
            );
          })}
        </ScrollView>
      )}
    </Felt>
  );
}

/** One AI character's card: how often you meet and who gets the better of whom. */
function Regular({ r }: { r: CharacterRelation }) {
  // A nemesis: at least a few hands together and they clearly have your number.
  const rival = r.handsTogether >= 8 && r.theirWins + r.iDealtIn >= 2 * (r.myWins + r.theyDealtIn) + 3;
  return (
    <View style={styles.regular}>
      <Text style={styles.regularAvatar}>{r.avatar}</Text>
      <View style={styles.regularText}>
        <Text style={styles.regularName}>
          {getLocale() === 'en' && r.nameEn ? r.nameEn : r.name}
          <Text style={[styles.bond, rival && styles.bondRival]}>{`  ${T.record.bond(r.handsTogether, rival)}`}</Text>
        </Text>
        <Text style={styles.regularLine}>{T.record.together(r.handsTogether)}</Text>
        <Text style={styles.regularLine}>{T.record.headToHead(r.myWins, r.theirWins)}</Text>
        <Text style={styles.regularLine}>{T.record.dealIns(r.iDealtIn, r.theyDealtIn)}</Text>
      </View>
    </View>
  );
}

function Stats({ stats }: { stats: PlayerStats }) {
  const { width, height, fontScale, large } = useViewport();
  // Multiple wins or deal-ins in a single hand are possible.
  const perHundred = (n: number) => stats.handsPlayed > 0 ? formatNumber(Math.round(n * 100 / stats.handsPlayed)) : '—';
  const cells = [
    [T.record.games, formatNumber(stats.gamesPlayed)],
    [T.record.hands, formatNumber(stats.handsPlayed)],
    [T.record.winRate, perHundred(stats.wins)],
    [T.record.selfDraws, formatNumber(stats.selfDraws)],
    [T.record.dealInRate, perHundred(stats.dealIns)],
    [T.record.bestFan, stats.bestFan === null ? '—' : T.fan(stats.bestFan)],
  ];
  // Choose one column count for both rows, including space for grouping separators.
  const available = Math.min(900, width - 2 * screenInsets(width, height).paddingHorizontal);
  const cellWidth = Math.max(88, ...cells.map(([, value]) => value.length * 15 + 8)) * fontScale;
  const basis = !large && available >= 3 * cellWidth + 12 ? '30%' : available >= 2 * cellWidth + 6 ? '46%' : '100%';
  return (
    <View style={styles.stats}>
      {cells.map(([label, value]) => (
        <View key={label} accessible style={[styles.stat, { flexBasis: basis }]}>
          <Text style={styles.statValue}>{value}</Text>
          <Text style={styles.statLabel}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

const tileName = (t: TileKind) => T.tileSpoken(rankOf(t), suitOf(t));

function describe(a: Action, name: (s: Seat) => string): string {
  const r = T.replay;
  switch (a.type) {
    case 'swap':
      return r.swap(name(a.seat));
    case 'dingque':
      return r.dingque(name(a.seat), SUIT_NAMES[a.suit]);
    case 'discard':
      return r.discard(name(a.seat), tileName(a.tile));
    case 'selfKong':
      return r.selfKong(name(a.seat), tileName(a.tile));
    case 'pong':
      return r.pong(name(a.seat));
    case 'kong':
      return r.kong(name(a.seat));
    case 'hu':
      return r.hu(name(a.seat));
    case 'zimo':
      return r.zimo(name(a.seat));
    case 'pass':
      return r.pass(name(a.seat));
  }
}

/** Steps through the logged actions on a local copy of the hand; passes are skipped as steps of their own. */
function ReplayView({ replay, steps, onClose }: ReturnType<typeof prepareReplay> & { onClose(): void }) {
  useBackPress(() => {
    onClose();
    return true;
  });
  const verified = useMemo(() => replay.commitment && replay.salt && verifyDeal(replay.commitment, replay.seed, replay.salt), [replay]);
  const { width, height, large } = useViewport();
  const narrow = large || width < 580;
  const tileWidth = Math.max(16, Math.min(24, Math.floor((width - 65) / 14)));
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = steps.length - 1;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const jump = (step: number) => {
    clearTimeout(timer.current);
    setPlaying(false);
    setIndex(step);
  };
  // Playback stops by itself at the end of the hand.
  const running = playing && index < last;

  useEffect(() => {
    if (!running) return;
    timer.current = setTimeout(() => setIndex(index + 1), 700);
    return () => clearTimeout(timer.current);
  }, [running, index, last]);

  const { state, action } = steps[index];
  const result = state.result;
  const name = (s: Seat) => replay.seats.find(player => player.seat === s)?.name ?? '';
  // My seat first, then around the table in turn order.
  const order = [0, 1, 2, 3].map((k) => ((replay.mySeat + k) % 4) as Seat).filter((seat) => replay.ruleSet.seats.includes(seat));

  return (
    <Felt style={screenInsets(width, height)}>
      <View style={styles.header}>
        <Btn icon={ChevronLeft} iconOnly label={T.record.back} onPress={onClose} />
        <Text accessibilityRole="header" style={styles.title}>{T.replay.title(replay.handIndex)}</Text>
        <Text style={styles.stepText}>{T.replay.step(index, last)}</Text>
      </View>
      <View style={styles.controls}>
        <Btn icon={SkipBack} iconOnly label={T.firstStep} disabled={index === 0} onPress={() => jump(0)} />
        <Btn icon={ChevronLeft} iconOnly label={T.prevStep} disabled={index === 0} onPress={() => jump(index - 1)} />
        <Btn
          icon={running ? Pause : Play} iconOnly disabled={last === 0} label={running ? T.replay.pause : T.replay.play}
          primary
          onPress={() => {
            if (running) jump(index);
            else {
              if (index >= last) setIndex(0);
              setPlaying(true);
            }
          }}
        />
        <Btn icon={ChevronRight} iconOnly label={T.nextStep} disabled={index === last} onPress={() => jump(index + 1)} />
        <Btn icon={SkipForward} iconOnly label={T.lastStep} disabled={index === last} onPress={() => jump(last)} />
      </View>
      <ScrollView contentContainerStyle={styles.seats}>
        <Text accessibilityLiveRegion="polite" style={styles.moveText}>{action ? describe(action, name) : T.replay.start}</Text>
        {result && (
          <View style={styles.replayScores}>
            <Text style={styles.moveText}>{T.handResult}</Text>
            {order.map(seat => (
              <Text key={seat} style={styles.moveText}>{name(seat)} {formatDelta(result.deltas[seat])}</Text>
            ))}
          </View>
        )}
        {verified === false && <Text accessibilityRole="alert" style={styles.fair}>{T.fairness.failed}</Text>}
        {verified && <Text style={styles.fair}>{T.fairness.replay(replay.seed)}</Text>}
        {replay.seatUnknown ? <Text style={styles.fair}>{T.record.unknownSeat}</Text>
          : <ReviewBar steps={steps} seat={replay.mySeat} index={index} onJump={jump} />}
        {order.map((seat) => {
          const p = state.players[seat];
          const acting = action?.seat === seat;
          return (
            <View key={seat} style={[styles.seat, narrow && styles.stacked, acting && styles.seatActing, p.won && styles.seatWon]}>
              <View style={!narrow && styles.seatInfo}>
                <Text style={styles.seatName} numberOfLines={1}>
                  {name(seat)}
                  {seat === state.dealer ? ` · ${T.dealer}` : ''}
                </Text>
                <Text style={styles.seatSub}>
                  {p.voidSuit !== null ? T.voidSuit(SUIT_NAMES[p.voidSuit]) : ''}
                  {p.won ? ` · ${p.won.selfDraw ? T.zimo : T.hu} ${T.fan(p.won.fan)}` : ''}
                </Text>
              </View>
              <View style={[styles.seatTiles, narrow && { flex: 0 }]}>
                <View style={styles.handRow}>
                  {p.hand.map((t, i) => (
                    <Tile key={i} tile={t} width={tileWidth} />
                  ))}
                  <Melds melds={p.melds} tileWidth={20} />
                </View>
                <View style={styles.pondRow}>
                  {p.discards.map((d, i) => (
                    <Tile key={i} tile={d.tile} width={16} dimmed={d.claimed} highlighted={acting && action?.type === 'discard' && i === p.discards.length - 1} />
                  ))}
                </View>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </Felt>
  );
}

/** The review points as chips (tap to jump), and the explanation for the move on screen. */
function ReviewBar({ steps, seat, index, onJump }: {
  steps: Parameters<typeof scheduleReview>[0]; seat: Seat; index: number; onJump(step: number): void;
}) {
  const [notes, setNotes] = useState<ReviewNote[] | null>(null);
  useEffect(() => scheduleReview(steps, seat, setNotes), [steps, seat]);
  if (!notes) return <View style={styles.review}><Text style={styles.reviewTitle}>{T.review.title}</Text><Text style={styles.reviewText}>{T.loading}</Text></View>;
  const current = notes.find((n) => n.step === index);
  return (
    <View style={styles.review}>
      <Text style={styles.reviewTitle}>
        {T.review.title}
        {notes.length ? <Text style={styles.reviewHint}>{`  ${T.review.hint}`}</Text> : null}
      </Text>
      {notes.length === 0 ? (
        <Text style={styles.reviewText}>{T.review.none}</Text>
      ) : (
        <View style={styles.reviewChips}>
          {notes.map((n) => (
            <Pressable key={n.step} onPress={() => onJump(n.step)} style={[styles.reviewChip, n.step === index && styles.reviewChipOn]} accessibilityRole="button" accessibilityState={{ selected: n.step === index }}>
              <Text style={[styles.reviewChipText, n.step === index && styles.reviewChipTextOn]}>{T.review.chip(n.step, tileName(n.played), tileName(n.better))}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {current && (
        <Text style={styles.reviewText}>
          {current.kind === 'shanten'
            ? T.review.shanten(tileName(current.played), tileName(current.better))
            : T.review.acceptance(tileName(current.played), tileName(current.better), current.playedAcceptance, current.betterAcceptance)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  title: { ...typography.title, color: colors.light, flex: 1 },
  tabs: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  empty: { textAlign: 'center', color: '#e4f4e7', padding: 24 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  body: { gap: 10, paddingBottom: 20, maxWidth: 900, width: '100%', alignSelf: 'center' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  stat: { flexGrow: 1, paddingHorizontal: 4, backgroundColor: colors.pine, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  statValue: { color: colors.highlight, fontSize: 22, fontWeight: '900', fontVariant: ['tabular-nums'] },
  statLabel: { textAlign: 'center', color: colors.subtle, fontSize: 12, fontWeight: '700' },
  section: { flex: 1, color: colors.subtle, fontWeight: '800', marginTop: 6 },
  regulars: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  regular: { flexGrow: 1, flexBasis: 220, flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 12, padding: 10 },
  regularAvatar: { fontSize: 32 },
  regularText: { flex: 1, gap: 1 },
  regularName: { color: '#fff', fontWeight: '900' },
  bond: { color: '#a5d6a7', fontSize: 12, fontWeight: '800' },
  bondRival: { color: '#ff8a80' },
  regularLine: { color: colors.subtle, fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: 'rgba(0,0,0,0.2)', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  pressed: pressFeedback,
  summary: { flex: 1, gap: 4 },
  when: { color: colors.subtle, fontSize: 12 },
  hand: { color: colors.light, fontWeight: '800' },
  delta: { color: '#e0f2e9', fontWeight: '900', fontSize: 18, textAlign: 'right', fontVariant: ['tabular-nums'] },
  plus: { color: colors.highlight },
  minus: { color: '#ff8a80' },
  controls: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  stepText: { color: colors.subtle, fontVariant: ['tabular-nums'], textAlign: 'right' },
  fair: { color: '#a5d6a7', fontSize: 12, alignSelf: 'center' },
  replayScores: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 12, rowGap: 4 },
  moveText: { color: colors.highlight, fontSize: 16, fontWeight: '800', alignSelf: 'center' },
  seats: { gap: 8, paddingBottom: 20 },
  review: { backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 12, padding: 8, gap: 6 },
  reviewTitle: { color: colors.highlight, fontWeight: '900' },
  reviewHint: { color: '#a5d6a7', fontWeight: '600', fontSize: 12 },
  reviewText: { color: colors.light, fontSize: 14, fontWeight: '700' },
  reviewChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  reviewChip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: 'rgba(255,255,255,0.12)' },
  reviewChipOn: { backgroundColor: colors.gold },
  reviewChipText: { color: colors.subtle, fontSize: 12, fontWeight: '700' },
  reviewChipTextOn: { color: colors.ink },
  seat: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.2)', borderRadius: 12, padding: 8, borderWidth: 2, borderColor: 'transparent' },
  seatActing: { borderColor: colors.gold },
  seatWon: { backgroundColor: 'rgba(120,20,20,0.45)' },
  seatInfo: { width: 130 },
  seatName: { color: '#fff', fontWeight: '800' },
  seatSub: { color: '#ffcdd2', fontSize: 12, fontWeight: '700' },
  seatTiles: { flex: 1, gap: 4 },
  handRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 1, flexWrap: 'wrap' },
  pondRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 1 },
});
