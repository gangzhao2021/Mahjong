/**
 * The human player's concealed hand. Tap a tile to select it and tap it again
 * (or double-tap, or swipe it upward) to discard (PRD §15). With a mouse,
 * tiles that can be discarded lift slightly on hover.
 */
import { colors } from '../theme';
import { rankOf, suitOf, type Suit, type Tile as TileKind } from '@mahjong/engine';
import { memo, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { T } from '../strings';
import { handAction, trackGesture, type Gesture } from './handGesture';
import { Tile, TILE_RATIO } from './Tile';

export interface HandTile {
  key: string;
  tile: TileKind;
}

interface Props {
  hand: TileKind[];
  /** The freshly drawn tile, shown slightly apart on the right. */
  drawn: TileKind | null;
  voidSuit: Suit | null;
  tileWidth: number;
  /** Tiles that may be discarded now; null = discarding not allowed. */
  discardable: TileKind[] | null;
  swapSuits?: Suit[];
  locked: boolean;
  handKey: string;
  selected: string[];
  onSelect(item: HandTile): void;
  onDiscard(tile: TileKind): void;
  /** Pointer moved onto a tile (or off all tiles: null); mouse only. */
  onHover?(item: HandTile | null): void;
  /** Small tiles (portrait phones): show the pressed tile enlarged above the finger, which covers it. */
  magnify?: boolean;
  /** Tiles that can be konged now: marked with a purple bar so the option is hard to miss. */
  kongable?: TileKind[];
  /** The three tiles just received in the swap: marked with a blue bar (one mark per received copy). */
  received?: TileKind[];
  /** Tiles whose discard leaves the hand ready: tagged 听 above. */
  readyAfter?: TileKind[];
}

/** Orders the hand by suit with the void suit last, and splits off the drawn tile. */
export function arrangeHand(hand: TileKind[], drawn: TileKind | null, voidSuit: Suit | null): { main: HandTile[]; drawn: HandTile | null } {
  const tiles = [...hand];
  let drawnItem: HandTile | null = null;
  if (drawn !== null) {
    const i = tiles.lastIndexOf(drawn);
    if (i >= 0) {
      tiles.splice(i, 1);
      drawnItem = { key: 'drawn', tile: drawn };
    }
  }
  const order = (t: TileKind) => (suitOf(t) === voidSuit ? 100 + t : t);
  tiles.sort((a, b) => order(a) - order(b));
  return { main: tiles.map((tile, i) => ({ key: `h${i}-${tile}`, tile })), drawn: drawnItem };
}

export function PlayerHand({ hand, drawn, voidSuit, tileWidth, discardable, swapSuits, locked, handKey, selected, onSelect, onDiscard, onHover, magnify = false, kongable = [], received = [], readyAfter = [] }: Props) {
  const arranged = useMemo(() => arrangeHand(hand, drawn, voidSuit), [hand, drawn, voidSuit]);
  const items = arranged.drawn ? [...arranged.main, arranged.drawn] : arranged.main;
  // Mark exactly as many copies as were received, so a tile already held twice shows one mark, not three.
  const receivedKeys = new Set<string>();
  for (const tile of received) {
    const item = items.find((i) => i.tile === tile && !receivedKeys.has(i.key));
    if (item) receivedKeys.add(item.key);
  }

  return (
    <View style={styles.row}>
      {items.map((item) => (
        <HandTileView
          key={item.key === 'drawn' ? `drawn-${item.tile}` : item.key}
          itemKey={item.key}
          handKey={handKey}
          tile={item.tile}
          width={tileWidth}
          gap={item.key === 'drawn' ? tileWidth * 0.4 : 1}
          selected={selected.includes(item.key)}
          canDiscard={discardable?.includes(item.tile) ?? false}
          locked={locked || (!swapSuits && !discardable)}
          dimmed={swapSuits ? !swapSuits.includes(suitOf(item.tile)) : discardable !== null && !discardable.includes(item.tile)}
          onSelect={onSelect}
          onDiscard={onDiscard}
          onHover={onHover}
          magnify={magnify}
          kongable={kongable.includes(item.tile)}
          received={receivedKeys.has(item.key)}
          ready={readyAfter.includes(item.tile)}
        />
      ))}
    </View>
  );
}

interface TileViewProps {
  itemKey: string;
  tile: TileKind;
  width: number;
  gap: number;
  selected: boolean;
  canDiscard: boolean;
  locked: boolean;
  handKey: string;
  dimmed: boolean;
  onSelect(item: HandTile): void;
  onDiscard(tile: TileKind): void;
  onHover?(item: HandTile | null): void;
  magnify: boolean;
  kongable: boolean;
  received: boolean;
  ready: boolean;
}

/** How much bigger the magnified tile is than the tile under the finger. */
const MAGNIFY = 1.8;

const HandTileView = memo(function HandTileView({ itemKey, handKey, tile, width, gap, selected, canDiscard, locked, dimmed, onSelect, onDiscard, onHover, magnify, kongable, received, ready }: TileViewProps) {
  const disabled = locked || dimmed;
  const item = useMemo(() => ({ key: itemKey, tile }), [itemKey, tile]);
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const lift = Math.round(width * 0.35);
  const pressStart = useRef<{ x: number; y: number; state: Gesture; discardable: boolean; selected: boolean; handKey: string } | null>(null);

  const track = ({ nativeEvent: e }: GestureResponderEvent) => {
    const start = pressStart.current;
    if (!start) return;
    start.state = trackGesture(start.state, e.pageX - start.x, e.pageY - start.y, e.touches.length);
    if (start.state === 'cancel') setPressed(false);
  };

  const onRelease = (event: GestureResponderEvent) => {
    track(event);
    setPressed(false);
    const start = pressStart.current;
    pressStart.current = null;
    if (!start || disabled || start.handKey !== handKey || start.selected !== selected || start.discardable !== canDiscard) return;
    // A second tap must still be on the selected tile, even after a quick change of selection.
    const action = handAction(start.state, event.nativeEvent.pageY - start.y, selected, canDiscard);
    if (action === 'discard') onDiscard(item.tile);
    if (action === 'select') onSelect(item);
  };

  // Marks above the tile differ in shape as well as colour; screen readers get them as words.
  const marks = [kongable && T.tileMarks.kong, received && T.tileMarks.received, ready && T.tileMarks.ready].filter(Boolean);
  const label = [T.tileSpoken(rankOf(item.tile), suitOf(item.tile)), ...marks].join(', ');

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityActions={disabled ? [] : [{ name: 'activate' }]}
      accessibilityHint={disabled ? undefined : canDiscard && selected ? T.tileMarks.discard : T.tileMarks.select}
      onAccessibilityAction={({ nativeEvent }) => {
        if (disabled || nativeEvent.actionName !== 'activate') return;
        if (canDiscard && selected) onDiscard(item.tile);
        else onSelect(item);
      }}
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      onStartShouldSetResponder={() => !disabled}
      onResponderTerminationRequest={() => true}
      onResponderGrant={(e) => {
        pressStart.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, state: 'tap', discardable: canDiscard, selected, handKey };
        setPressed(true);
      }}
      onResponderStart={track}
      onResponderMove={track}
      onResponderRelease={onRelease}
      onResponderTerminate={() => {
        pressStart.current = null;
        setPressed(false);
      }}
      onPointerEnter={(event) => {
        if (event.nativeEvent.pointerType === 'touch') return;
        setHovered(true);
        onHover?.(item);
      }}
      onPointerLeave={(event) => {
        if (event.nativeEvent.pointerType === 'touch') return;
        setHovered(false);
        onHover?.(null);
      }}
      style={{
        marginLeft: gap,
        minHeight: Math.max(44, Math.round(width * TILE_RATIO) + lift),
        justifyContent: 'flex-end',
        cursor: canDiscard ? 'pointer' : undefined,
        zIndex: pressed ? 10 : undefined,
      }}
    >
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ transform: [{ translateY: selected ? -lift : hovered && canDiscard ? -width * 0.12 : 0 }] }}>
          <Tile tile={item.tile} width={width} dimmed={dimmed} highlighted={selected} />
        {(kongable || received) && <View pointerEvents="none" style={[styles.mark, received && styles.receivedMark, kongable && styles.kongMark, { top: -Math.max(5, width * 0.14) }]} />}
        {ready && (
          <View pointerEvents="none" style={[styles.readyWrap, { top: -Math.max(5, width * 0.14) - 16 }]}>
            <Text maxFontSizeMultiplier={1.2} style={styles.readyMark}>{T.readyMark}</Text>
          </View>
        )}
      </View>
      {magnify && pressed && (
        <View pointerEvents="none" style={[styles.magnifier, { bottom: Math.max(46, width * TILE_RATIO + lift), left: (width - width * MAGNIFY) / 2 }]}>
          <Tile tile={item.tile} width={Math.round(width * MAGNIFY)} highlighted={selected} />
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  mark: { position: 'absolute', left: 2, right: 2, height: 4, borderRadius: 2 },
  // Same purple as the 杠 claim button.
  kongMark: { backgroundColor: '#9b6ae0' },
  // Hollow, so it reads differently from the solid kong bar without relying on colour.
  receivedMark: { height: 6, borderWidth: 1.5, borderColor: '#4fc3f7', backgroundColor: 'transparent' },
  readyWrap: { position: 'absolute', left: -6, right: -6, alignItems: 'center' },
  readyMark: { fontSize: 11, fontWeight: '900', color: colors.highlight, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 2 },
  magnifier: { position: 'absolute', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 8 },
});
