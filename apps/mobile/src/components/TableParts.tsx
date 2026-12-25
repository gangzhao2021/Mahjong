/** Small presentational pieces of the table: melds, ponds, seat cards, countdown. */
import { colors } from '../theme';
import type { DiscardRecord, Meld, Suit, WinRecord } from '@mahjong/engine';
import type { AiLevel, SeatInfo, TimerInfo } from '@mahjong/protocol';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SUIT_NAMES, T } from '../strings';
import { PopIn } from './PopIn';
import { Tile } from './Tile';

export function Melds({ melds, tileWidth }: { melds: Meld[]; tileWidth: number }) {
  if (!melds.length) return null;
  return (
    <View style={styles.melds}>
      {melds.map((m, i) => {
        const n = m.type === 'pong' ? 3 : 4;
        const concealed = m.type === 'concealedKong';
        return (
          <View key={i} style={styles.meld}>
            {Array.from({ length: n }, (_, k) => (
              // A concealed kong shows its two middle tiles face up to its owner, backs to others.
              <Tile key={k} tile={m.tile} width={tileWidth} back={concealed && (k === 0 || k === 3 || m.tile < 0)} />
            ))}
          </View>
        );
      })}
    </View>
  );
}

/**
 * A player's discards, laid out the way they land on a real table: in front of
 * that player, starting next to the compass and growing back toward them.
 * Side players' tiles lie sideways with their tops toward the centre.
 * side: 0 = me (bottom), 1 = right, 2 = top, 3 = left.
 */
export function Pond({ discards, tileWidth, perLine, side, lastDiscard }: { discards: DiscardRecord[]; tileWidth: number; perLine: number; side: 0 | 1 | 2 | 3; lastDiscard: boolean }) {
  const visible = discards.filter((d) => !d.claimed);
  const vertical = side === 1 || side === 3;
  const span = perLine * (tileWidth + 2);
  return (
    <View style={[styles.pond, POND_FLOW[side], vertical ? { height: span } : { width: span }]}>
      {visible.map((d, i) => (
        // Each discard pops in once, when it first lands in the pond.
        <PopIn key={i} from={1.08}>
          <Tile
            tile={d.tile}
            width={tileWidth}
            rotated={side === 3 ? true : side === 1 ? 'ccw' : undefined}
            highlighted={lastDiscard && i === visible.length - 1}
            style={{ margin: 1 }}
          />
        </PopIn>
      ))}
    </View>
  );
}

/** Reading order of each pond from its owner's seat; new lines are added on the owner's side. */
const POND_FLOW = {
  0: { flexDirection: 'row', flexWrap: 'wrap' },
  1: { flexDirection: 'column-reverse', flexWrap: 'wrap' },
  2: { flexDirection: 'row-reverse', flexWrap: 'wrap-reverse' },
  3: { flexDirection: 'column', flexWrap: 'wrap-reverse' },
} as const;

interface SeatCardProps {
  info: SeatInfo;
  score: number;
  voidSuit: Suit | null;
  dealer: boolean;
  active: boolean;
  /** Set once this seat has won (血战: they sit out while the others play on). */
  win: WinRecord | null;
  /** Wins this hand (more than one only in 血流成河). */
  winCount?: number;
  handCount: number;
  /** Portrait side seats: avatar, name, score and tiles left stacked in a narrow card. */
  compact?: boolean;
}

export function SeatCard({ info, score, voidSuit, dealer, active, win, winCount = win ? 1 : 0, handCount, compact }: SeatCardProps) {
  const won = win !== null;
  if (compact) {
    return (
      <View accessible style={[styles.card, styles.cardCompact, active && styles.cardActive, won && styles.cardWon]}>
        <Text allowFontScaling={false} style={styles.avatarCompact}>{info.avatar}</Text>
        <Text maxFontSizeMultiplier={1.3} style={[styles.name, styles.nameCompact]} numberOfLines={1}>
          {info.name}
        </Text>
        <View style={styles.badgesCompact}>
          {info.skill && <Text maxFontSizeMultiplier={1.3} style={[styles.badge, skillStyle(info.skill)]}>{T.aiLevels[info.skill]}</Text>}
          {dealer && <Text maxFontSizeMultiplier={1.3} style={[styles.badge, styles.dealerBadge]}>{T.dealer}</Text>}
          {voidSuit !== null && !won && (
            <Text maxFontSizeMultiplier={1.3} style={[styles.badge, styles.voidBadge]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {T.voidSuit(SUIT_NAMES[voidSuit])}
            </Text>
          )}
        </View>
        <Text maxFontSizeMultiplier={1.3} style={[styles.score, score > 0 ? styles.plus : score < 0 ? styles.minus : null]}>{score > 0 ? `+${score}` : score}</Text>
        {won ? (
          <Text maxFontSizeMultiplier={1.3} style={styles.winText}>{winCount > 1 ? T.winTimes(winCount) : win.selfDraw ? T.zimo : T.hu}</Text>
        ) : (
          <Text maxFontSizeMultiplier={1.3} style={styles.score}>{T.tilesInHand(handCount)}</Text>
        )}
      </View>
    );
  }
  return (
    <View accessible style={[styles.card, active && styles.cardActive, won && styles.cardWon]}>
      <Text allowFontScaling={false} style={styles.avatar}>{info.avatar}</Text>
      <View style={styles.cardText}>
        <View style={styles.nameRow}>
          <Text maxFontSizeMultiplier={1.3} style={styles.name} numberOfLines={1}>
            {info.name}
          </Text>
          {!info.isHuman && <Text maxFontSizeMultiplier={1.3} style={[styles.badge, styles.aiBadge]}>{T.aiBadge}</Text>}
          {info.skill && <Text maxFontSizeMultiplier={1.3} style={[styles.badge, skillStyle(info.skill)]}>{T.aiLevels[info.skill]}</Text>}
          {dealer && <Text maxFontSizeMultiplier={1.3} style={[styles.badge, styles.dealerBadge]}>{T.dealer}</Text>}
          {/* After a win the win line below says it all; the void suit no longer matters */}
          {voidSuit !== null && !won && <Text maxFontSizeMultiplier={1.3} style={[styles.badge, styles.voidBadge]}>{T.voidSuit(SUIT_NAMES[voidSuit])}</Text>}
        </View>
        <Text maxFontSizeMultiplier={1.3} style={[styles.score, score > 0 ? styles.plus : score < 0 ? styles.minus : null]}>
          {score > 0 ? `+${score}` : score}
          {!info.isHuman && !won ? `  · ${T.tilesInHand(handCount)}` : ''}
          {info.personality && !won ? <Text maxFontSizeMultiplier={1.3} style={styles.personality}>{`  ${info.personality}`}</Text> : null}
        </Text>
        {win && (
          <View style={styles.winRow}>
            <Text maxFontSizeMultiplier={1.3} style={styles.winText}>{winCount > 1 ? T.winTimes(winCount) : win.selfDraw ? T.zimo : T.hu}</Text>
            <Tile tile={win.tile} width={16} highlighted />
            <Text maxFontSizeMultiplier={1.3} style={styles.winText}>{T.fan(win.fan)}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

const secondsLeft = (timer: TimerInfo | null, receivedAt: number, now: number): number | null =>
  timer ? Math.max(0, Math.ceil((timer.remainingMs - Math.max(0, now - receivedAt)) / 1000)) : null;

/**
 * Seconds left on the server timer, ticking locally. It polls every 250 ms but only changes (and
 * re-renders the table) when the displayed second does.
 */
export function useCountdown(timer: TimerInfo | null, receivedAt: number): number | null {
  const [tick, setTick] = useState<{ timer: TimerInfo | null; receivedAt: number; seconds: number | null }>(() => ({
    timer,
    receivedAt,
    seconds: secondsLeft(timer, receivedAt, Date.now()),
  }));
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => {
      const seconds = secondsLeft(timer, receivedAt, Date.now());
      setTick((t) => (t.timer === timer && t.receivedAt === receivedAt && t.seconds === seconds ? t : { timer, receivedAt, seconds }));
    }, 250);
    return () => clearInterval(id);
  }, [timer, receivedAt]);
  // A freshly received snapshot shows its own time right away, before the first poll.
  if (tick.timer !== timer || tick.receivedAt !== receivedAt) return timer ? Math.ceil(timer.remainingMs / 1000) : null;
  return tick.seconds;
}

const skillStyle = (skill: AiLevel) => (skill === 'expert' ? styles.skillExpert : skill === 'intermediate' ? styles.skillIntermediate : styles.skillBeginner);

const styles = StyleSheet.create({
  backsRow: { flexDirection: 'row', gap: 1 },
  backsColumn: { flexDirection: 'column', gap: 1 },
  compass: {
    width: 112,
    height: 112,
    flexShrink: 0,
    borderRadius: 16,
    backgroundColor: '#103e35',
    borderWidth: 2,
    borderColor: '#9d9161',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wind: { position: 'absolute', color: '#c3dbcc', fontSize: 13, fontWeight: '900' },
  windActive: { color: colors.gold, textShadowColor: '#ffb300', textShadowRadius: 8 },
  compassWall: { maxWidth: 68, color: '#fff2cd', fontSize: 13, fontWeight: '700' },
  compassTimer: { maxWidth: 68, color: '#fff', fontSize: 28, fontWeight: '900', fontVariant: ['tabular-nums'] },
  compassTimerLow: { color: '#ffab91' },
  melds: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  meld: { flexDirection: 'row' },
  pond: { alignContent: 'flex-start' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  cardActive: { borderColor: colors.gold },
  cardWon: { borderColor: '#ef5350', backgroundColor: 'rgba(120,20,20,0.55)' },
  winRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  winText: { color: '#ffcdd2', fontSize: 12, fontWeight: '900' },
  avatar: { fontSize: 25, backgroundColor: '#f5e9cb', borderRadius: 17, overflow: 'hidden', textAlign: 'center', width: 34, lineHeight: 34 },
  cardCompact: { flexDirection: 'column', gap: 1, paddingHorizontal: 4, width: '100%' },
  avatarCompact: { fontSize: 20, backgroundColor: '#f5e9cb', borderRadius: 14, overflow: 'hidden', textAlign: 'center', width: 28, lineHeight: 28 },
  nameCompact: { fontSize: 11, maxWidth: '100%' },
  badgesCompact: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 2 },
  // Badges wrap under the name rather than pushing the card past the screen edge.
  cardText: { flexShrink: 1 },
  nameRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  name: { color: '#fff', fontWeight: '700', fontSize: 13, maxWidth: 90 },
  badge: { fontSize: 10, fontWeight: '800', paddingHorizontal: 4, borderRadius: 4, overflow: 'hidden' },
  dealerBadge: { backgroundColor: colors.gold, color: '#5d4100' },
  // AI-generated characters are always labelled as AI (Appendix D.4).
  aiBadge: { backgroundColor: '#80deea', color: '#004d55' },
  personality: { color: '#b2dfdb', fontSize: 11 },
  // How strong each AI plays at this table: green easy, grey medium, orange hard.
  skillBeginner: { backgroundColor: '#c5e1a5', color: '#33691e' },
  skillIntermediate: { backgroundColor: '#b0bec5', color: '#263238' },
  skillExpert: { backgroundColor: '#ff8a65', color: '#4e1600' },
  voidBadge: { backgroundColor: colors.soft, color: colors.body },
  score: { color: '#e0f2e9', fontSize: 12, fontVariant: ['tabular-nums'] },
  plus: { color: colors.highlight },
  minus: { color: '#ff8a80' },
});

/** An opponent's concealed tiles, seen from the back: a row across the top, a column on the sides. */
export function ConcealedTiles({ count, width, vertical }: { count: number; width: number; vertical?: boolean }) {
  if (count <= 0) return null;
  return (
    <View style={vertical ? styles.backsColumn : styles.backsRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: count }, (_, i) => (
        <Tile key={i} tile={null} back width={width} rotated={vertical} />
      ))}
    </View>
  );
}

/** Seat winds around the wall count and timer; the edge of the player to act lights up. */
export function Compass({ winds, active, wallCount, timer }: { winds: string[]; active: number | null; wallCount: string; timer: number | null }) {
  // winds[i] / active use sides: 0 = me (bottom), 1 = right, 2 = top, 3 = left.
  const edge = (side: number) => [styles.wind, WIND_POSITION[side], active === side && styles.windActive];
  return (
    <View style={styles.compass} accessible
      accessibilityLabel={[wallCount, active !== null && T.activeWind(winds[active]), timer !== null && T.timeLeft(timer)].filter(Boolean).join(', ')}>
      {[0, 1, 2, 3].map((side) => (
        <Text key={side} maxFontSizeMultiplier={1.2} style={edge(side)}>
          {winds[side]}
        </Text>
      ))}
      <Text maxFontSizeMultiplier={1.2} numberOfLines={1} adjustsFontSizeToFit style={styles.compassWall}>{wallCount}</Text>
      {timer !== null && <Text maxFontSizeMultiplier={1.1} numberOfLines={1} adjustsFontSizeToFit style={[styles.compassTimer, timer <= 5 && styles.compassTimerLow]}>{timer}</Text>}
    </View>
  );
}

const WIND_POSITION = [
  { bottom: 2, alignSelf: 'center' },
  { right: 4, top: '40%' },
  { top: 2, alignSelf: 'center' },
  { left: 4, top: '40%' },
] as const;
