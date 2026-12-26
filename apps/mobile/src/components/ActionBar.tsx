/** Context buttons above the hand: swap, dingque, claims, self-draw, kong, discard. */
import { colors, size, space, typography, pressed as pressFeedback } from '../theme';
import { Lightbulb, type LucideIcon } from 'lucide-react-native';
import { rankOf, suitOf, swapGiver, type Action, type HandView, type Seat, type Suit, type Tile } from '@mahjong/engine';
import type { DistributiveOmit } from '@mahjong/protocol';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { playSfx } from '../audio/sound';
import { SUIT_NAMES, T } from '../strings';
import { useSeconds } from './TableClock';
import { Tile as TileView } from './Tile';

type Intent = DistributiveOmit<Action, 'seat'>;

interface Props {
  locked: boolean;
  inlineClaims: boolean;
  view: HandView;
  selectedTiles: Tile[];
  tileWidth: number;
  onAct(action: Intent): void;
  /** Ask for the AI's pick (discard) or recommendation (claim). */
  onHint(): void;
  /** The AI's recommendation for the current claim, once asked for. */
  claimHint: Intent | null;
  nameOf(seat: Seat): string;
}

/**
 * Choices that pop up where another button just was (定缺 right after 确认换牌, a claim over 出牌)
 * ignore taps for a moment, so a late tap meant for the old button can't choose for the player.
 */
const ARM_MS = 600;

/** True once `mode` has been showing for ARM_MS; false again as soon as it goes away. */
export function useArmed(mode: string | null): boolean {
  const [armedMode, setArmedMode] = useState<string | null>(null);
  useEffect(() => {
    if (mode === null) return;
    const id = setTimeout(() => setArmedMode(mode), ARM_MS);
    return () => {
      clearTimeout(id);
      setArmedMode(null);
    };
  }, [mode]);
  return mode !== null && armedMode === mode;
}

export function ActionBar({ locked, inlineClaims, view, selectedTiles, tileWidth, onAct, onHint, claimHint, nameOf }: Props) {
  const legal = view.legal;
  const me = view.players[view.seat];
  const stage = view.stage;
  const claiming = (stage.kind === 'claim' || stage.kind === 'robKong') && stage.myOptions && !stage.responded;
  // Do not restart the guard when another claimant answers the same discard.
  const offer = claiming ? `${stage.kind}:${stage.tile}:${stage.kind === 'claim' ? stage.discarder : stage.konger}` : null;
  const armed = useArmed(legal.dingque ? 'dingque' : offer ?? (legal.zimo || legal.selfKong?.length ? `turn:${view.version}` : null));

  if (view.phase === 'swap') {
    if (!legal.swapSuits) return <Hint text={T.swapWaiting} />;
    const valid =
      selectedTiles.length === 3 &&
      selectedTiles.every((t) => suitOf(t) === suitOf(selectedTiles[0])) &&
      legal.swapSuits.includes(suitOf(selectedTiles[0]));
    return (
      <Bar>
        <Hint text={T.swapHint(selectedTiles.length)} />
        <Btn label={T.swapConfirm} primary={valid} disabled={locked || !valid} onPress={() => onAct({ type: 'swap', tiles: selectedTiles })} />
      </Bar>
    );
  }

  if (view.phase === 'dingque') {
    if (!legal.dingque) return <Hint text={T.dingqueWaiting} />;
    const hand = me.hand ?? [];
    const counts = [0, 1, 2].map((s) => hand.filter((t) => suitOf(t) === s).length);
    const suggested = counts.indexOf(Math.min(...counts));
    return (
      <Bar>
        {/* Who the three new tiles came from (they are marked in the hand), so the player can read that seat */}
        <Hint
          text={
            view.swapDirection
              ? `${T.swapDirection[view.swapDirection]} · ${view.swapReceived ? `${T.swapReceivedFrom(nameOf(swapGiver(view.seat, view.swapDirection)))} · ` : ''}${T.dingqueHint}`
              : T.dingqueHint
          }
        />
        {([0, 1, 2] as Suit[]).map((suit) => (
          <Btn
            key={suit}
            label={`${T.voidSuit(SUIT_NAMES[suit])} (${counts[suit]})`}
            primary={suit === suggested}
            disabled={locked || !armed}
            onPress={() => onAct({ type: 'dingque', suit })}
          />
        ))}
      </Bar>
    );
  }

  if (claiming) {
    const options: ClaimOption[] = [];
    if (legal.hu) options.push('hu');
    if (legal.kong) options.push('kong');
    if (legal.pong) options.push('pong');
    options.push('pass');
    return (
      <ClaimFan
        inline={inlineClaims}
        tile={stage.tile}
        tileWidth={tileWidth}
        options={options}
        suggested={options.find(option => option === claimHint?.type) ?? null}
        disabled={locked || !armed}
        onAct={(type) => onAct({ type })}
        onHint={onHint}
      />
    );
  }

  if ((stage.kind === 'claim' || stage.kind === 'robKong') && stage.responded) return <Hint text={T.claimWaiting} />;

  if (stage.kind === 'turn' && stage.seat === view.seat && legal.discard) {
    const selected = selectedTiles.length === 1 ? selectedTiles[0] : null;
    const choice = selected !== null && legal.discard.includes(selected) ? selected : null;
    const voidFirst = me.voidSuit !== null && legal.discard.every((t) => suitOf(t) === me.voidSuit) && (me.hand ?? []).some((t) => suitOf(t) !== me.voidSuit);
    return (
      <Bar>
        {choice === null && <Hint text={voidFirst ? T.voidFirst : T.discardHint} />}
        <Btn icon={Lightbulb} label={T.hint} disabled={locked} onPress={onHint} />
        {legal.zimo && <Btn label={T.zimo} disabled={locked || !armed} big danger onPress={() => onAct({ type: 'zimo' })} />}
        {legal.selfKong?.map((tile) => (
          <Btn key={tile} disabled={locked || !armed} big kong label={`${T.kong} ${T.tileSpoken(rankOf(tile), suitOf(tile))}`} onPress={() => onAct({ type: 'selfKong', tile })} />
        ))}
        {choice !== null && (
          <Btn label={T.discard + ' ' + T.tileSpoken(rankOf(choice), suitOf(choice))} tile={choice} disabled={locked} primary onPress={() => onAct({ type: 'discard', tile: choice })} />
        )}
      </Bar>
    );
  }
  return null;
}

type ClaimOption = 'hu' | 'kong' | 'pong' | 'pass';

/** Colour per claim: win red, kong purple, pong orange; pass stays a quiet outline. */
const CLAIM_STYLE: Record<ClaimOption, { fill: string; edge: string; ink: string }> = {
  hu: { fill: colors.danger, edge: colors.dangerEdge, ink: colors.light },
  kong: { fill: '#7b4bc4', edge: '#4e2c86', ink: '#fff' },
  pong: { fill: '#ffa63d', edge: '#a85d00', ink: '#402300' },
  pass: { fill: colors.pine, edge: 'rgba(255,255,255,0.55)', ink: colors.subtle },
};

const CLAIM_LABEL: Record<ClaimOption, () => string> = { hu: () => T.hu, kong: () => T.kong, pong: () => T.pong, pass: () => T.pass };

/** Size of the claim fan for a given hand tile width (the table keeps other things clear of it). */
export function claimFanSize(tileWidth: number) {
  const button = Math.round(Math.max(50, tileWidth * 1.15));
  const radius = Math.round(button * 1.3);
  const centerTile = Math.round(tileWidth * 0.85);
  const height = radius + button / 2 + centerTile * 1.4 * 0.5 + 12;
  return { button, radius, centerTile, height, width: radius * 2 + button + 8 };
}

/**
 * The claim choices fanned out in a half circle around the tile on offer, so
 * every option is about the same reach. It floats above the hand (absolute),
 * so the table layout doesn't jump when a claim comes up.
 */
function ClaimFan({
  inline,
  disabled,
  tile,
  tileWidth,
  options,
  suggested,
  onAct,
  onHint,
}: {
  inline: boolean;
  disabled: boolean;
  tile: Tile;
  tileWidth: number;
  options: ClaimOption[];
  suggested: ClaimOption | null;
  onAct(type: ClaimOption): void;
  onHint(): void;
}) {
  const countdown = useSeconds('claim');
  const suggestion = suggested ? T.hintClaim(CLAIM_LABEL[suggested]()) : '';
  const { button, radius, width, centerTile, height } = claimFanSize(inline ? 32 : tileWidth);
  const cx = width / 2;
  const cy = height - (centerTile * 1.36) / 2 - 4;
  // Spread over an arc from upper left (165°) to upper right (15°), so even two options form a fan.
  const angles = options.length === 1 ? [90] : options.map((_, i) => 165 - (150 * i) / (options.length - 1));
  return (
    <View style={inline ? styles.claimRow : [styles.fan, { width, height }]} pointerEvents="box-none">
      {/* Reserve the label before the choices so requesting a hint never moves a target. */}
      {inline && <Text accessibilityLiveRegion="polite" style={styles.inlineSuggestion}>{suggestion}</Text>}
      <View style={inline ? undefined : [styles.fanTile, { left: cx - centerTile / 2, top: cy - (centerTile * 1.36) / 2 }]}>
        <TileView tile={tile} width={centerTile} highlighted />
      </View>
      {options.map((option, i) => {
        const a = (angles[i] * Math.PI) / 180;
        const look = CLAIM_STYLE[option];
        const isSuggested = suggested === option;
        const size = option === 'pass' ? Math.round(button * 0.86) : button;
        const label = CLAIM_LABEL[option]();
        // Leave room for four-letter labels and the suggested action's border.
        const fontSize = Math.round(size * (label.length > 1 ? 0.3 : option === 'pass' ? 0.36 : 0.44));
        return (
          <Pressable
            key={option}
            accessibilityRole="button"
            disabled={disabled}
            accessibilityState={{ disabled }}
            accessibilityLabel={`${label} · ${T.tileSpoken(rankOf(tile), suitOf(tile))}`}
            onPress={() => {
              playSfx('tap', 0.5);
              onAct(option);
            }}
            style={({ pressed }) => [
              styles.fanButton,
              !inline && {
                position: 'absolute',
                left: cx + radius * Math.cos(a) - size / 2,
                top: cy - radius * Math.sin(a) - size / 2,
              },
              {
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: look.fill,
                borderColor: look.edge,
                borderWidth: option === 'pass' ? 2 : 0,
                borderBottomWidth: option === 'pass' ? 2 : 5,
              },
              isSuggested && styles.fanSuggested,
              disabled && { opacity: 0.55 },
              pressed && pressFeedback,
            ]}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.fanText, { color: look.ink, fontSize }]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
      <Pressable accessibilityRole="button" accessibilityLabel={T.hint} disabled={disabled} onPress={onHint} style={({ pressed }) => [styles.fanHint, inline && styles.inlineHint, pressed && pressFeedback]}>
        <Lightbulb size={19} color="#ffe19b" />
      </Pressable>
      {/* Seconds left to decide, right next to the choices (turns red for the last five) */}
      {countdown !== null && (
        <View style={[styles.fanTimer, inline && styles.inlineHint, countdown <= 5 && styles.fanTimerLow]}>
          <Text style={styles.fanTimerText}>{countdown}</Text>
        </View>
      )}
      {!inline && !!suggestion && <Text accessibilityLiveRegion="polite" style={styles.fanSuggestion}>{suggestion}</Text>}
    </View>
  );
}

function Bar({ children }: { children: React.ReactNode }) {
  return <View style={styles.bar}>{children}</View>;
}

function Hint({ text }: { text: string }) {
  return <Text style={styles.hint}>{text}</Text>;
}

interface BtnProps {
  silent?: boolean;
  icon?: LucideIcon;
  iconOnly?: boolean;
  tile?: Tile;
  label: string;
  onPress(): void;
  disabled?: boolean;
  primary?: boolean;
  expanded?: boolean;
  selected?: boolean;
  danger?: boolean;
  big?: boolean;
  /** Purple, like the 杠 claim button. */
  kong?: boolean;
}

export function Btn({ silent, icon: Icon, iconOnly, tile, label, onPress, disabled, primary, expanded, selected, danger, big, kong }: BtnProps) {
  const ink = disabled ? colors.disabledInk : danger || kong || (iconOnly && !primary) ? colors.light : colors.ink;
  return (
    <Pressable
      onPress={() => {
        if (!silent) playSfx('tap', 0.5);
        onPress();
      }}
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled, expanded, selected }}
      accessibilityLabel={label}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.btn,
        iconOnly && styles.tool,
        primary && styles.primary,
        danger && styles.danger,
        kong && styles.kong,
        big && styles.big,
        disabled && styles.disabled,
        pressed && pressFeedback,
      ]}
    >
      {Icon && <Icon size={iconOnly ? size.toolIcon : size.icon} color={ink} />}
      {tile !== undefined && <TileView tile={tile} width={30} />}
      {!iconOnly && <Text style={[styles.btnText, big && styles.bigText, { color: ink }]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fan: { position: 'absolute', right: 0, bottom: 0 },
  fanTile: { position: 'absolute' },
  claimRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 },
  fanButton: {
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  fanSuggested: { shadowColor: colors.gold, shadowOpacity: 1, shadowRadius: 14, borderColor: colors.gold, borderWidth: 3 },
  inlineHint: { position: 'relative', width: 42, height: 42 },
  inlineSuggestion: { color: colors.highlight, fontWeight: '800', fontSize: 13, width: 116, textAlign: 'right' },
  fanText: { fontWeight: '900' },
  fanHint: { position: 'absolute', right: 0, top: 0, width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  fanTimer: { position: 'absolute', left: 0, top: 0, minWidth: 34, height: 34, borderRadius: 17, paddingHorizontal: 6, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  fanTimerLow: { backgroundColor: colors.danger },
  fanTimerText: { color: '#fff', fontSize: 16, fontWeight: '900', fontVariant: ['tabular-nums'] },
  fanSuggestion: { position: 'absolute', right: 40, top: 7, color: colors.highlight, fontSize: 13, fontWeight: '800' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' },
  hint: { color: colors.subtle, fontSize: 13, marginRight: 4 },
  btn: {
    flexDirection: 'row',
    gap: space.small,
    maxWidth: '100%',
    minWidth: 52,
    minHeight: size.control,
    paddingHorizontal: space.group,
    paddingVertical: 4,
    borderRadius: size.radius,
    backgroundColor: colors.secondary,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderColor: '#cbc6b6',
  },
  tool: { minWidth: size.tool, width: size.tool, minHeight: size.tool, paddingHorizontal: 0, borderWidth: 1, borderBottomWidth: 1, borderColor: '#56836e', backgroundColor: colors.pine },
  primary: { backgroundColor: colors.gold, borderColor: '#c49000' },
  danger: { backgroundColor: colors.danger, borderColor: colors.dangerEdge },
  kong: { backgroundColor: CLAIM_STYLE.kong.fill, borderColor: CLAIM_STYLE.kong.edge },
  big: { minWidth: 64, minHeight: 48 },
  disabled: { backgroundColor: colors.disabled, borderColor: '#b9c4ba' },
  btnText: { ...typography.button, flexShrink: 1 },
  bigText: { fontSize: 20, lineHeight: 26 },
});
