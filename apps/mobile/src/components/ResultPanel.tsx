/** Hand / game settlement overlay. */
import { patternFan, verifyDeal, type HandResult, type Pattern, type Seat, type WinRecord } from '@mahjong/engine';
import type { RankResult, TableSnapshot } from '@mahjong/protocol';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { PATTERN_NAMES, PAYMENT_NAMES, T } from '../strings';
import { Btn } from './ActionBar';
import { useOverlayEdges } from './Felt';
import { PopIn } from './PopIn';
import { Melds } from './TableParts';
import { Tile } from './Tile';

interface Props {
  chatButton: ReactNode;
  table: TableSnapshot;
  result: HandResult;
  countdown: number | null;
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

export function ResultPanel({ chatButton, table, result, countdown, handCoins, gameCoins, rank, committedAt, onNextHand, onNewGame, onHome }: Props) {
  // In a friend room the next hand waits for everyone; show that this player is ready.
  const [ready, setReady] = useState(false);
  // Winning hands as large as the panel allows: up to 18 tiles (four kongs) on a line or two.
  const { width } = useWindowDimensions();
  const edges = useOverlayEdges(12);
  const handTile = Math.max(20, Math.min(34, Math.floor((Math.min(width - 24, PANEL_MAX_WIDTH) - 48) / 15.5)));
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

  return (
    <View style={[styles.backdrop, edges]}>
      <View style={styles.panel}>
        <View style={styles.heading}>
          <Text style={styles.title}>
            {table.gameOver ? T.gameResult : T.handResult} · {T.hand(table.handIndex, table.handsPerGame)} ·{' '}
            {result.reason === 'threeWon' ? T.allButOneWon(table.view.ruleSet.seats.length) : T.wallExhausted}
          </Text>
          {chatButton}
        </View>
        {/* Coins spring in once the wallet update arrives */}
        {table.stake.multiplier > 0 && handCoins !== null && (
          <PopIn key={handCoins} from={1.8} style={[styles.coinBadge, handCoins < 0 && styles.coinLoss]}>
            <Text style={styles.coins}>
              🪙 {T.handCoins(handCoins)}
              {table.gameOver ? `   ${T.gameCoins(gameCoins)}` : ''}
            </Text>
          </PopIn>
        )}
        {rank && (
          <PopIn from={1.6} style={[styles.rankBadge, rank.after.tier !== rank.before.tier && styles.rankUp]}>
            <Text style={styles.rankText}>
              🏅 {T.rank.result(rank.place, rank.change)}
              {rank.after.tier !== rank.before.tier ? `   ${T.rank.promoted(T.rank.tiers[rank.after.tier])}` : ''}
            </Text>
          </PopIn>
        )}
        <ScrollView style={styles.scroll} contentContainerStyle={{ gap: 6 }}>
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
                • {T.paymentExplain[p.reason]?.(name(p.from), name(p.to), p.amount) ?? `${PAYMENT_NAMES[p.reason]}${T.colon}${name(p.from)} → ${name(p.to)} ${p.amount}`}
              </Text>
            ))}
          <View style={styles.scores}>
            <View style={styles.scoreRow}>
              <Text style={styles.cell} />
              <Text style={[styles.num, styles.columnHead]}>{T.scoreColumns.hand}</Text>
              <Text style={[styles.total, styles.columnHead]}>{T.scoreColumns.total}</Text>
            </View>
            {/* Empty seats at two- and three-player tables have nothing to show */}
            {table.seats.filter((s) => !s.empty).map((s) => {
              const delta = result.deltas[s.seat];
              return (
                <View key={s.seat} style={styles.scoreRow}>
                  <Text style={styles.cell}>
                    {s.avatar} {s.name}
                    {s.seat === table.view.seat ? T.me : ''} {tag(s.seat)}
                  </Text>
                  <Text style={[styles.num, delta > 0 ? styles.plus : delta < 0 ? styles.minus : null]}>
                    {delta > 0 ? `+${delta}` : delta}
                  </Text>
                  <Text style={styles.total}>{table.totals[s.seat]}</Text>
                </View>
              );
            })}
          </View>
        </ScrollView>
        <DealCheck deal={table.deal} committedAt={committedAt} />
        <View style={styles.buttons}>
          {table.gameOver ? (
            <>
              <Btn label={T.backHome} primary={table.stake.kind === 'friend'} onPress={onHome} />
              {/* A friend room closes when its game starts, so "again" would start a solo game: friends regroup from the lobby */}
              {table.stake.kind !== 'friend' && <Btn label={T.newGame} primary onPress={onNewGame} />}
            </>
          ) : (
            <Btn
              label={ready && table.stake.kind === 'friend' ? T.friend.readyWaiting : countdown !== null ? `${T.nextHand} (${countdown})` : T.nextHand}
              primary={!ready}
              onPress={() => {
                setReady(true);
                onNextHand();
              }}
            />
          )}
        </View>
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
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" style={styles.dealRow}>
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
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panel: {
    backgroundColor: '#fdfaf2',
    borderRadius: 16,
    padding: 16,
    width: '100%',
    maxWidth: PANEL_MAX_WIDTH,
    maxHeight: '100%',
    gap: 10,
  },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flexShrink: 1, fontSize: 17, fontWeight: '800', color: '#3e2723' },
  coins: { fontSize: 17, fontWeight: '900', color: '#5d4100' },
  coinBadge: { alignSelf: 'flex-start', backgroundColor: '#ffe082', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4 },
  coinLoss: { backgroundColor: '#ffccbc' },
  deal: { gap: 4 },
  dealRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  dealText: { color: '#2e7d32', fontSize: 12, fontWeight: '800' },
  dealBad: { color: '#c62828' },
  dealLink: { color: '#6d4c41', fontSize: 12, textDecorationLine: 'underline' },
  dealDetails: { gap: 2, backgroundColor: '#f5f0e1', borderRadius: 8, padding: 8 },
  dealMono: { fontSize: 11, color: '#4e342e', fontFamily: 'monospace' },
  dealHow: { fontSize: 11, color: '#6d4c41', marginTop: 2 },
  rankBadge: { alignSelf: 'flex-start', backgroundColor: '#e0f2f1', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4 },
  rankUp: { backgroundColor: '#ffd54f' },
  rankText: { fontSize: 15, fontWeight: '900', color: '#004d40' },
  scroll: { flexGrow: 0 },
  win: { backgroundColor: '#fff3e0', borderRadius: 10, padding: 8, gap: 3 },
  winText: { fontWeight: '700', color: '#4e342e' },
  patternRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  pattern: { color: '#bf360c', fontSize: 12, fontWeight: '700', backgroundColor: '#ffe0b2', borderRadius: 6, paddingHorizontal: 6, overflow: 'hidden' },
  payLine: { color: '#4e342e', fontSize: 13 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 6 },
  hand: { flexDirection: 'row', flexWrap: 'wrap', gap: 1 },
  details: { color: '#5d4037', fontSize: 13 },
  scores: { gap: 4, marginTop: 4 },
  scoreRow: { flexDirection: 'row', alignItems: 'center' },
  cell: { flex: 1, color: '#37474f' },
  num: { width: 70, textAlign: 'right', fontWeight: '800', fontVariant: ['tabular-nums'], color: '#455a64' },
  total: { width: 70, textAlign: 'right', color: '#78909c', fontVariant: ['tabular-nums'] },
  columnHead: { fontSize: 12, fontWeight: '700', color: '#90a4ae' },
  plus: { color: '#2e7d32' },
  minus: { color: '#c62828' },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
});
