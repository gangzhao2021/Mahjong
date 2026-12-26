/** Hand / game settlement overlay. */
import { colors, size, space, typography } from '../theme';
import { patternFan, verifyDeal, type HandResult, type Pattern, type Seat, type WinRecord } from '@mahjong/engine';
import type { RankResult, TableSnapshot } from '@mahjong/protocol';
import { Coins, Medal } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { formatDelta, formatNumber, PATTERN_NAMES, PAYMENT_NAMES, seatStatus, T } from '../strings';
import { scoreRows } from '../game/scoreRows';
import { Btn, useArmed } from './ActionBar';
import { useOverlayEdges } from './Felt';
import { PopIn } from './PopIn';
import { Melds } from './TableParts';
import { useSeconds } from './TableClock';
import { Tile } from './Tile';

interface Props {
  hidden?: boolean;
  locked: boolean;
  chatButton: ReactNode;
  table: TableSnapshot;
  result: HandResult;
  /** Coins settled for this hand, once the wallet update has arrived. */
  handCoins: number | null;
  gameCoins: number;
  /** Rank change for this game, once it is over (ranked tables only). */
  rank: RankResult | null;
  /** The deal commitment this client saw at the start of the hand (null if it joined later). */
  committedAt: string | null;
  onNextHand(): void;
  onNewGame(): void;
  onHome(): void;
}

function NextHandButton({ friend, ready, locked, onNextHand }: { locked: boolean; friend: boolean; ready: boolean; onNextHand(): void }) {
  const countdown = useSeconds('nextHand');
  return (
    <Btn
      label={ready && friend ? T.friend.readyWaiting : countdown !== null ? `${T.nextHand} (${countdown})` : T.nextHand}
      disabled={locked || (ready && friend)}
      primary={!ready}
      onPress={onNextHand}
    />
  );
}

export function ResultPanel({ locked, hidden, chatButton, table, result, handCoins, gameCoins, rank, committedAt, onNextHand, onNewGame, onHome }: Props) {
  // Winning hands as large as the panel allows: up to 18 tiles (four kongs) on a line or two.
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 430;
  const edges = useOverlayEdges(compact ? 6 : 12);
  const wideScores = [...result.deltas, ...table.totals].some(n => formatDelta(n).length * fontScale > 7);
  const flow = wideScores || fontScale >= 1.35 || height - Number(edges.paddingTop) - Number(edges.paddingBottom) < 240;
  const handTile = Math.max(16, Math.min(34, Math.floor((Math.min(width - 24, PANEL_MAX_WIDTH) - 61) / 14)));
  const name = (seat: Seat) => table.seats[seat].name;
  // Who actually paid: on a self-draw only the players still in the hand (血战 winners who left don't).
  const payers = (w: WinRecord) => {
    if (!w.selfDraw) return T.paysOne(name(w.from!), w.score);
    if (!w.paidBy) return T.paysEach(w.score);
    return w.paidBy.length === 1 ? T.paysOne(name(w.paidBy[0]), w.score) : T.paysSeveral(w.paidBy.map(name), w.score);
  };
  const draw = result.drawSettlement;
  const tag = (seat: Seat) => {
    if (!draw) return '';
    if (draw.huaZhu.includes(seat)) return T.huaZhu;
    if (draw.ready.includes(seat)) return T.ready;
    if (draw.notReady.includes(seat)) return T.notReady;
    return '';
  };

  const heading = (
    <View style={styles.heading}>
      <View style={styles.summary}>
        <Text accessibilityRole="header" style={styles.title}>{table.gameOver ? T.gameResult : T.handResult}</Text>
        <Text style={styles.subtitle}>
          {T.hand(table.handIndex, table.handsPerGame)} · {result.reason === 'threeWon' ? T.allButOneWon(table.view.ruleSet.seats.length) : T.wallExhausted}
        </Text>
      </View>
      {chatButton}
    </View>
  );
  const armed = useArmed('result');
  const disabled = locked || !armed;
  const actions = (
    <View style={styles.buttons}>
      {table.waitingForPlayers ? (
        <Text accessibilityLiveRegion="polite" style={styles.fullCell}>{T.friend.restoring}</Text>
      ) : table.gameOver ? (
        <>
          <Btn label={T.backHome} disabled={disabled} primary={table.stake.kind === 'friend'} onPress={onHome} />
          {/* A friend room closes when its game starts, so "again" would start a solo game: friends regroup from the lobby */}
          {table.stake.kind !== 'friend' && <Btn label={T.newGame} disabled={disabled} primary onPress={onNewGame} />}
        </>
      ) : (
        <NextHandButton locked={disabled} ready={!!table.readyForNextHand} friend={table.stake.kind === 'friend'} onNextHand={onNextHand} />
      )}
    </View>
  );
  return (
    <View accessibilityViewIsModal={!hidden} accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} style={[styles.backdrop, edges]}>
      <View style={[styles.panel, compact && styles.compact]}>
        {!flow && heading}
        <ScrollView style={styles.scroll} contentContainerStyle={{ gap: 10 }}>
          {flow && heading}
          {table.stake.multiplier > 0 && handCoins === null && (
            <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{T.settling}</Text>
          )}
          {(rank || (table.stake.multiplier > 0 && handCoins !== null)) && (
            <View style={[styles.rewards, compact && styles.wideRewards]}>
              {table.stake.multiplier > 0 && handCoins !== null && (
                <PopIn key={handCoins} from={1.08} style={[styles.reward, compact && styles.inlineReward]}>
                  <Coins size={19} color={colors.highlight} />
                  <View style={styles.amounts}>
                    <Text style={styles.coins}>{T.handCoins(handCoins)}</Text>
                    {handCoins > result.deltas[table.mySeat] * table.stake.multiplier && (
                      <Text style={styles.capped}>{T.lossCapped}</Text>
                    )}
                    {table.gameOver && <Text style={styles.coins}>{T.gameCoins(gameCoins)}</Text>}
                  </View>
                </PopIn>
              )}
              {rank && (
                <View style={[styles.reward, compact && styles.inlineReward]}>
                  <Medal size={19} color={colors.highlight} />
                  <Text style={styles.rankText}>
                    {T.rank.result(rank.place, rank.change)}
                    {rank.after.tier !== rank.before.tier ? `   ${T.rank.promoted(T.rank.tiers[rank.after.tier])}` : ''}
                  </Text>
                </View>
              )}
            </View>
          )}
          <View style={styles.scores}>
            {!flow && <View style={styles.scoreRow}>
              <Text style={[styles.cell, styles.columnHead]}>{T.scores}</Text>
              <Text style={[styles.num, styles.columnHead]}>{T.scoreColumns.hand}</Text>
              <Text style={[styles.total, styles.columnHead]}>{T.scoreColumns.total}</Text>
            </View>}
            {/* Empty seats at two- and three-player tables have nothing to show */}
            {scoreRows(table.seats, table.view.seat, result.deltas, table.totals).map(({ player: s, delta, total }) => {
              return (
                <View key={s.seat} accessible style={[styles.scoreRow, flow && styles.stacked, s.seat === table.view.seat && styles.mine]}>
                  <Text style={flow ? styles.fullCell : styles.cell}>
                    {s.avatar} {s.name}
                    {s.seat === table.view.seat ? T.me : ''} {tag(s.seat)}{!table.gameOver && seatStatus(s) ? ' · ' + seatStatus(s) : ''}
                  </Text>
                  <Text style={[flow ? styles.fullCell : styles.num, delta > 0 ? styles.plus : delta < 0 ? styles.minus : null]}>
                    {flow && T.scoreColumns.hand + T.colon}{formatDelta(delta)}
                  </Text>
                  <Text style={flow ? styles.fullCell : styles.total}>{flow && T.scoreColumns.total + T.colon}{formatNumber(total)}</Text>
                </View>
              );
            })}
          </View>
          {result.wins.map((w) => (
            <View key={w.order} style={styles.win}>
              <Text style={styles.winText}>
                {name(w.seat)} {w.selfDraw ? T.zimo : `${T.hu}${T.dealtInBy(name(w.from!))}`}
              </Text>
              {/* Each pattern with the fan it adds, then the total and who pays */}
              <View style={styles.patternRow}>
                {w.patterns.map((p, i) => (
                  <Text key={i} style={styles.pattern}>
                    {PATTERN_NAMES[p]} {patternLabel(p)}
                  </Text>
                ))}
              </View>
              <Text style={styles.payLine}>
                {fanSummary(w)} → {payers(w)}
              </Text>
              {/* Pongs and kongs first, then the concealed hand with the winning tile lit */}
              <View style={styles.tiles}>
                <Melds melds={w.melds} tileWidth={handTile} />
                <View style={styles.hand}>
                  {w.hand.map((t, i) => (
                    <Tile key={i} tile={t} width={handTile} highlighted={t === w.tile && i === w.hand.lastIndexOf(t)} />
                  ))}
                </View>
              </View>
            </View>
          ))}
          {result.payments
            .filter((p) => p.reason !== 'win')
            .map((p, i) => (
              <Text key={i} style={styles.details}>
                • {T.paymentExplain[p.reason]?.(name(p.from), name(p.to), p.amount) ?? `${PAYMENT_NAMES[p.reason]}${T.colon}${name(p.from)} → ${name(p.to)} ${formatNumber(p.amount)}`}
              </Text>
            ))}
          <DealCheck deal={table.deal} committedAt={committedAt} />
          {flow && actions}
        </ScrollView>
        {!flow && actions}
      </View>
    </View>
  );
}

/** The commit–reveal check for this hand, with the numbers one tap away. */
function DealCheck({ deal, committedAt }: { deal: TableSnapshot['deal']; committedAt: string | null }) {
  const [open, setOpen] = useState(false);
  if (!deal.commitment || deal.seed === null || deal.salt === null) return null;
  // The commitment must be the one shown before the deal, and must match the revealed seed.
  const ok = (committedAt === null || committedAt === deal.commitment) && verifyDeal(deal.commitment, deal.seed, deal.salt);
  return (
    <View style={styles.deal}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.dealRow}>
        <Text style={[styles.dealText, !ok && styles.dealBad]}>{ok ? T.fairness.verified : T.fairness.failed}</Text>
        <Text style={styles.dealLink}>{open ? T.fairness.hide : T.fairness.details}</Text>
      </Pressable>
      {open && (
        <View style={styles.dealDetails}>
          <Text style={styles.dealMono}>{T.fairness.commitment(deal.commitment)}</Text>
          <Text style={styles.dealMono}>{T.fairness.revealed(deal.seed, deal.salt)}</Text>
          <Text style={styles.dealHow}>{T.fairness.how}</Text>
        </View>
      )}
    </View>
  );
}

function patternLabel(p: Pattern): string {
  const fan = patternFan(p);
  if (fan !== null) return fan > 0 ? `+${T.patternFan(fan)}` : '';
  return p === 'ziMo' ? '' : T.maxFanPattern;
}

/** "2 番（4 倍）", plus "封顶 4 番" when the patterns add up to more than the cap. */
function fanSummary(w: WinRecord): string {
  const raw = w.patterns.reduce((sum, p) => sum + (patternFan(p) ?? 0), 0);
  return raw > w.fan ? `${T.fanTimes(w.fan)} · ${T.fanCapped(w.fan)}` : T.fanTimes(w.fan);
}

const PANEL_MAX_WIDTH = 640;

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panel: {
    backgroundColor: colors.paper,
    borderRadius: size.panelRadius,
    padding: space.panel,
    width: '100%',
    maxWidth: PANEL_MAX_WIDTH,
    maxHeight: '100%',
    gap: 10,
  },
  compact: { padding: 10, gap: 6 },
  wideRewards: { flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 7, alignItems: 'center' },
  inlineReward: { flexGrow: 1, flexBasis: 200 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  summary: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { fontSize: 13, color: colors.muted },
  rewards: { backgroundColor: colors.pine, borderRadius: 14, padding: 12, gap: 7 },
  reward: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  amounts: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  coins: { fontSize: 16, fontWeight: '900', color: colors.highlight, fontVariant: ['tabular-nums'] },
  capped: { color: colors.light, fontSize: 13, width: '100%' },
  rankText: { flex: 1, fontSize: 14, fontWeight: '800', color: colors.light },
  deal: { gap: 4 },
  dealRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  dealText: { color: '#2e7d32', fontSize: 12, fontWeight: '800' },
  dealBad: { color: colors.danger },
  dealLink: { color: colors.muted, fontSize: 12, textDecorationLine: 'underline' },
  dealDetails: { gap: 2, backgroundColor: '#f5f0e1', borderRadius: 8, padding: 8 },
  dealMono: { fontSize: 11, color: colors.body, fontFamily: 'monospace' },
  dealHow: { fontSize: 12, color: colors.muted, marginTop: 2 },
  scroll: { flexGrow: 0 },
  win: { backgroundColor: '#fff3e0', borderRadius: 10, padding: 8, gap: 3 },
  winText: { fontWeight: '700', color: colors.body },
  patternRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  pattern: { color: '#bf360c', fontSize: 12, fontWeight: '700', backgroundColor: '#ffe0b2', borderRadius: 6, paddingHorizontal: 6, overflow: 'hidden' },
  payLine: { color: colors.body, fontSize: 13 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 6 },
  hand: { flexDirection: 'row', flexWrap: 'wrap', gap: 1 },
  details: { color: colors.muted, fontSize: 13 },
  scores: { gap: 1 },
  mine: { backgroundColor: '#ffedb8', borderRadius: 9 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 4, paddingVertical: 8 },
  fullCell: { color: colors.body, fontWeight: '700', fontVariant: ['tabular-nums'] },
  scoreRow: { paddingHorizontal: 6, minHeight: 32, flexDirection: 'row', alignItems: 'center' },
  cell: { flex: 1, color: colors.body },
  num: { width: 70, textAlign: 'right', fontWeight: '800', fontVariant: ['tabular-nums'], color: colors.body },
  total: { width: 70, textAlign: 'right', color: colors.body, fontVariant: ['tabular-nums'] },
  columnHead: { fontSize: 12, fontWeight: '700', color: colors.muted },
  plus: { color: '#2e7d32' },
  minus: { color: colors.danger },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10 },
});
