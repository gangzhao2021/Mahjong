import { colors, switchColors } from '../theme';
import { Ellipsis, Layers, MessageCircle, Zap } from 'lucide-react-native';
import { chooseAction, chooseDiscard, chooseSwap } from '@mahjong/ai-play';
import { suitOf, type Action, type GameEvent, type HandView, type Seat, type Suit, type Tile as TileKind } from '@mahjong/engine';
import type { DistributiveOmit, TableSnapshot } from '@mahjong/protocol';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TableClock, useSeconds } from '../components/TableClock';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pulse } from '../audio/sound';
import { ActionBar, Btn, claimFanSize } from '../components/ActionBar';
import { DISCARD_WIDTH } from '../components/bubbleLayout';
import { ChatPanel, SpeechBubbles } from '../components/Chat';
import { arrangeHand, PlayerHand, type HandTile } from '../components/PlayerHand';
import { PopIn } from '../components/PopIn';
import { ResultPanel } from '../components/ResultPanel';
import { Sheet } from '../components/Sheet';
import { Felt } from '../components/Felt';
import { useBackPress } from '../components/useBackPress';
import { HandWarnings, InsightPanel, TileTracker } from '../components/Insight';
import { handTileWidth } from '../game/handLayout';
import { readyDiscards } from '../game/insight';
import { autoMove, updateAutoSettings, useAutoSettings, type AutoSettings } from '../game/autoActions';
import { useTableFeedback } from '../audio/tableFeedback';
import { MuteButton } from '../components/MuteButton';
import { useSettings } from '../settings';
import { Compass, ConcealedTiles, Melds, Pond, SeatCard } from '../components/TableParts';
import { Tile, TILE_RATIO } from '../components/Tile';
import type { GameApi, TimedEvent } from '../net/useGame';
import { T, tableName } from '../strings';
import { markTipSeen, useTipPending, type TipId } from '../tips';

/** Position of a seat relative to the viewer: 0 bottom, 1 right, 2 top, 3 left (turn order is counter-clockwise). */
type Side = 0 | 1 | 2 | 3;

interface Callout {
  id: number;
  side: Side;
  text: string;
  /** 胡 / 自摸: bigger, golden and longer. */
  win: boolean;
}

interface Spotlight {
  id: number;
  side: Side;
  seat: Seat;
  tile: TileKind;
}

export function GameScreen({ game, onNewGame, lesson }: { lesson?: { coach: ReactNode; interactive: boolean; showHint(): void }; game: GameApi & { table: TableSnapshot }; onNewGame(): void }) {
  const { table, receivedAt } = game;
  const view = table.view;
  const me = view.players[view.seat];
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const safeWidth = window.width - insets.left - insets.right;
  const safeHeight = window.height - insets.top - insets.bottom;
  const settings = useSettings();
  // Big screens (desktop browsers, tablets) get the phone layout scaled up as a whole, so tiles,
  // seats, buttons and text keep their proportions instead of shrinking into the corners.
  // Portrait phones get their own layout: side players shrink to narrow cards and the hand takes the full width.
  const portrait = safeHeight > safeWidth;
  const design = portrait ? PORTRAIT_DESIGN : LANDSCAPE_DESIGN;
  const scale = Math.max(1, Math.min(safeWidth / design.width, safeHeight / design.height));
  const width = safeWidth / scale;
  const height = safeHeight / scale;
  const smallTile = Math.max(
    16,
    Math.min(Math.round(30 * settings.tileScale), Math.floor((portrait ? width / 19 : height / 18) * settings.tileScale)),
  );
  const pondRow = portrait ? POND_LINE_PORTRAIT : POND_ROW;
  const pondColumn = portrait ? POND_LINE_PORTRAIT : POND_COLUMN;
  // Portrait ponds take the whole middle of the screen, so they size to it rather than to the tile scale.
  const [middleSize, setMiddleSize] = useState<{ width: number; height: number } | null>(null);
  const [pondHeight, setPondHeight] = useState(0);
  const pondScale = middleSize && pondHeight ? Math.min(1, middleSize.height / pondHeight) : 1;
  const pondTile = portrait && middleSize ? portraitPondTile(middleSize, smallTile) : smallTile;
  const seatAt = (side: Side) => ((view.seat + side) % 4) as Seat;
  const sideOf = (seat: Seat) => ((seat - view.seat + 4) % 4) as Side;

  const [selection, setSelection] = useState<{ handKey: string; tiles: HandTile[] }>({ handKey: '', tiles: [] });
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  // Messages from the other seats since the chat panel was last open.
  // Lines from players this player blocked stay out of the panel, the bubbles and the unread count.
  const chat = useMemo(() => (game.blocked.length ? game.chat.filter((e) => !game.blocked.includes(e.seat)) : game.chat), [game.chat, game.blocked]);
  const [chatSeenId, setChatSeenId] = useState(() => game.chat.at(-1)?.id ?? -1);
  const latestChatId = game.chat.at(-1)?.id ?? -1;
  const showChat = (open: boolean) => {
    setChatSeenId(latestChatId);
    setChatOpen(open);
  };
  const unreadChat = chatOpen ? 0 : chat.filter((e) => e.id > chatSeenId && e.seat !== view.seat).length;
  const { callouts, spotlight } = useTableMoments(game.events, sideOf, view);
  useTableFeedback(game.events, chat, table, settings, game.blocked, game.status === 'online');

  const stage = view.stage;
  const activeSeat: Seat | null = stage.kind === 'turn' ? stage.seat : null;
  const lastDiscarder: Seat | null = stage.kind === 'claim' ? stage.discarder : null;
  // The latest discard stays marked until the next one, so it is easy to find in the ponds.
  let latestDiscarder: Seat | null = null;
  for (let i = game.events.length - 1; i >= 0 && latestDiscarder === null; i--) {
    const e = game.events[i].event;
    if (e.type === 'discard') latestDiscarder = e.seat;
  }
  const markedPond = lastDiscarder ?? latestDiscarder;
  const marked = (seat: Seat) => markedPond === seat && view.players[seat].discards.at(-1)?.claimed === false;
  const iWon = me.won !== null;
  const drawn = stage.kind === 'turn' && stage.seat === view.seat ? stage.drawn : null;
  // Size my tiles so the seat card, melds (drawn at 3/4 size) and the whole hand fit on one row.
  // In portrait the seat card and melds sit above the hand, which gets the whole width.
  const meldTiles = me.melds.reduce((n, m) => n + (m.type === 'pong' ? 3 : 4), 0);
  const handTile = handTileWidth(width - (portrait ? 8 : 24), me.handCount, drawn !== null, settings.tileScale,
    portrait ? 0 : MY_SEAT_WIDTH, portrait ? 0 : meldTiles, portrait ? 0 : me.melds.length);

  // Selections only make sense for the hand they were made on.
  const decision = `${table.gameId}:${table.handIndex}:${view.version}`;
  const locked = !!table.waitingForPlayers || game.waiting || game.status !== 'online';
  // Other seats may submit swaps while I am editing mine. Discards belong to one turn only.
  const handKey = view.phase === 'swap' ? `${table.handIndex}:swap:${(me.hand ?? []).join(',')}` : decision;
  // Swap three starts with the expert's pick already selected; the player can confirm or change it.
  const suggestion = useMemo(() => view.phase === 'swap' ? swapSuggestion(view, me.hand ?? [], drawn, me.voidSuit) : null,
    [view, me.hand, drawn, me.voidSuit]);
  const useLocalPick = selection.handKey === handKey && !(view.phase === 'swap' && view.swapSelection);
  const selected = table.autoPlay ? [] : useLocalPick ? selection.tiles : suggestion ?? [];

  const [hovered, setHovered] = useState<HandTile | null>(null);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  // Portrait keeps 托管 and chat on the top bar; the rest drop down from ⋯.
  const [moreOpen, setMoreOpen] = useState(false);
  // Small landscape phones (e.g. 568 wide) can't fit six menu buttons beside the opposite seat either.
  const compactMenu = portrait || width / window.fontScale < COMPACT_MENU_WIDTH;
  const auto = useAutoSettings();
  // Keep the room's pace in line with the player's setting.
  const setFastPace = game.setFastPace;
  // Friend rooms keep everyone's pace, so the setting is not sent there.
  const friendTable = table.stake.kind === 'friend';
  useEffect(() => {
    if (game.status === 'online' && !friendTable && table.fastPace !== settings.fastPace) setFastPace(settings.fastPace);
  }, [game.status, friendTable, table.fastPace, settings.fastPace, setFastPace]);
  // Shortcut moves, at most one per view version, after a short beat so the player sees what happened.
  const autoActed = useRef<string | null>(null);
  const inTutorial = !!lesson;
  const explaining = lesson && !lesson.interactive;
  const chatButton = inTutorial ? null : (
    <Btn icon={MessageCircle} iconOnly={!portrait && width < 640 && !unreadChat} label={`${T.chat}${unreadChat ? ` · ${unreadChat}` : ''}`} primary={unreadChat > 0} onPress={() => showChat(true)} />
  );
  const shortcut = useMemo(() => (inTutorial || table.autoPlay || me.won ? null : autoMove(view, auto)), [inTutorial, table.autoPlay, me.won, view, auto]);
  const act = game.act;
  useEffect(() => {
    if (locked || !shortcut || autoActed.current === decision) return;
    const timer = setTimeout(() => {
      if (autoActed.current === decision) return;
      autoActed.current = decision;
      act(shortcut);
    }, 500);
    return () => clearTimeout(timer);
  }, [shortcut, decision, act, locked]);
  // The AI's recommendation for the claim in front of me, kept only for that view.
  const [claimHint, setClaimHint] = useState<{ decision: string; action: DistributiveOmit<Action, 'seat'> } | null>(null);
  const myDiscard = stage.kind === 'turn' && stage.seat === view.seat && !!view.legal.discard;
  // A tile can leave the hand while the pointer is still "on" it (no leave event when it unmounts).
  const hoveredTile = hovered && (me.hand ?? []).includes(hovered.tile) ? hovered.tile : null;
  const focusTile = myDiscard ? (hoveredTile ?? (selected.length === 1 ? selected[0].tile : null)) : null;
  const onHint = () => {
    if (myDiscard) {
      const pick = chooseDiscard(view, 'expert', () => 0.5);
      const arranged = arrangeHand(me.hand ?? [], drawn, me.voidSuit);
      const items = arranged.drawn ? [...arranged.main, arranged.drawn] : arranged.main;
      const item = items.find((i) => i.tile === pick);
      if (item) setSelection({ handKey, tiles: [item] });
      return;
    }
    const action = chooseAction(view, 'expert', () => 0.5);
    if (action) {
      const { seat: _seat, ...intent } = action;
      setClaimHint({ decision, action: intent as DistributiveOmit<Action, 'seat'> });
    }
  };

  const onSelect = useCallback((item: HandTile) => {
    pulse('select');
    setSelection(previous => {
      const current = previous.handKey === handKey ? previous.tiles : suggestion ?? [];
      let tiles: HandTile[];
      if (current.some(s => s.key === item.key)) tiles = current.filter(s => s.key !== item.key);
      else if (view.phase === 'swap') tiles = [...current.filter(s => suitOf(s.tile) === suitOf(item.tile)), item].slice(-3);
      else tiles = [item];
      return { handKey, tiles };
    });
  }, [handKey, suggestion, view.phase]);
  const manualAction = useCallback((action: Parameters<GameApi['act']>[0]) => {
    if (locked) return;
    autoActed.current = decision;
    pulse('confirm');
    act(action);
  }, [act, decision, locked]);
  const onDiscard = useCallback((tile: TileKind) => manualAction({ type: 'discard', tile }), [manualAction]);
  // Tiles whose discard makes the hand ready, marked 听 in the hand (setting; not while auto-playing).
  const readyAfter = useMemo(() => (settings.markReady && !table.autoPlay ? readyDiscards(view) : []), [view, settings.markReady, table.autoPlay]);
  // Lessons explain each step themselves, so the one-time tips stay out of the tutorial.
  const tip = useTipPending(table.autoPlay || inTutorial ? null : tipFor(view));
  const tipId = tip ? tipFor(view) : null;
  const inlineClaims = !portrait && height < 430;
  const fan = tipId === 'claim' || (tipId === 'win' && stage.kind !== 'turn') ? claimFanSize(handTile) : null;
  // Once a hand has ended its scores are already part of the game totals.
  const scoreOf = (seat: Seat) => table.totals[seat] + (view.phase === 'ended' ? 0 : view.scores[seat]);
  // Settlement arrives after the table snapshot; prefer the newer wallet total for this game.
  const gameCoins = game.lastWallet?.gameId === table.gameId ? game.lastWallet.gameTotal : table.coinChange;

  const backTile = Math.round(smallTile * 0.8);
  // The opposite player's face-down row shrinks to fit beside their card, so a wide menu (English) can't push it over
  // the card; with too little room it is left out (the card already says how many tiles they hold).
  const [topSeatWidth, setTopSeatWidth] = useState<number | null>(null);
  // The card grows with its badges and the language, so it is measured too.
  const [topCardRoom, setTopCardRoom] = useState(TOP_CARD_ROOM);
  const topBackTile = (count: number) => (topSeatWidth === null ? backTile : Math.min(backTile, Math.floor((topSeatWidth - topCardRoom) / (count + 0.5))));
  const opponent = (side: Side) => {
    const seat = seatAt(side);
    // Two- and three-player tables leave seats empty: nothing to draw there.
    if (table.seats[seat]?.empty) return <View style={styles.emptySeat} />;
    const p = view.players[seat];
    const seatCard = (compact?: boolean) => (
      <SeatCard
        compact={compact}
        info={table.seats[seat]}
        score={scoreOf(seat)}
        voidSuit={p.voidSuit}
        dealer={view.dealer === seat}
        active={activeSeat === seat}
        win={p.won}
        winCount={p.winCount}
        handCount={p.handCount}
      />
    );
    const card = seatCard();
    // Face-down tiles sit between the player and the centre of the table.
    if (portrait) {
      // Portrait: all three opponents sit in a row at the top as narrow cards (tiles left are on them),
      // melds and any revealed hand underneath, so the ponds get the whole width of the screen.
      // Each takes a third of the width; melds and a winner's hand wrap inside it.
      const column = Math.floor((width - 40) / 3);
      const tiny = Math.max(12, Math.min(18, Math.floor(column / 7)));
      return (
        <View style={[styles.opponent, { width: column }]}>
          {seatCard(true)}
          <Melds melds={p.melds} tileWidth={tiny} />
          {p.hand && (
            <View style={styles.revealed}>
              {p.hand.map((t, i) => (
                <Tile key={i} tile={t} width={tiny} />
              ))}
            </View>
          )}
        </View>
      );
    }
    const sideLimit = middleSize ? Math.floor(middleSize.height / Math.max(1, p.handCount)) - 1 : 0;
    const backWidth = side === 2 ? topBackTile(p.handCount) : Math.min(sideLimit, Math.round(backTile * 0.75));
    const backs = p.hand || backWidth < MIN_BACK_TILE ? null : <ConcealedTiles count={p.handCount} width={backWidth} vertical={side !== 2} />;
    const revealed = p.hand && (
      <View style={styles.revealed}>
        {p.hand.map((t, i) => (
          <Tile key={i} tile={t} width={smallTile} />
        ))}
      </View>
    );
    if (side === 2) {
      // Melds go under the backs so the top row never pushes the hand info off screen.
      return (
        <View style={[styles.opponent, styles.row, styles.shrink]}>
          <View style={{ maxWidth: '100%' }} onLayout={(e) => setTopCardRoom(Math.ceil(e.nativeEvent.layout.width) + TOP_CARD_GAP)}>{card}</View>
          <View style={[styles.opponent, styles.shrink]}>
            {backs}
            <Melds melds={p.melds} tileWidth={Math.round(smallTile * 0.85)} />
            {revealed}
          </View>
        </View>
      );
    }
    const info = (
      <View style={[styles.opponent, styles.column]}>
        {card}
        <Melds melds={p.melds} tileWidth={smallTile} />
        {revealed}
      </View>
    );
    return (
      <View style={styles.sideSeat}>
        {side === 3 ? info : backs}
        {side === 3 ? backs : info}
      </View>
    );
  };
  const windOf = (side: Side) => T.winds[(seatAt(side) - view.dealer + 4) % 4];

  // In the portrait ⋯ drop-down every choice also closes the drop-down.
  const closeMore = () => setMoreOpen(false);
  // Back closes what is open on top of the table, then asks before leaving the game.
  useBackPress(() => {
    if (locked) return true;
    if (confirmLeave) setConfirmLeave(false);
    else if (moreOpen) setMoreOpen(false);
    else if (autoOpen) setAutoOpen(false);
    else if (trackerOpen) setTrackerOpen(false);
    else if (chatOpen) showChat(false);
    else if (inTutorial || table.gameOver) game.leaveGame();
    else setConfirmLeave(true);
    return true;
  });
  const leaveButton = (then?: () => void) => (
    <Btn
      label={T.leave}
      onPress={() => {
        then?.();
        if (table.gameOver) game.leaveGame();
        else setConfirmLeave(true);
      }}
    />
  );
  const menuExtras = (then?: () => void) => (
    <>
      <MuteButton then={then} />
      <Btn
        icon={Layers} label={T.tracker}
        primary={trackerOpen}
        onPress={() => {
          then?.();
          setTrackerOpen(!trackerOpen);
        }}
      />
      <Btn
        icon={Zap} label={T.autoMenu}
        primary={auto.win || auto.noClaims || auto.tsumogiri}
        onPress={() => {
          then?.();
          setAutoOpen(!autoOpen);
        }}
      />
    </>
  );

  const overlay = chatOpen || confirmLeave || trackerOpen || autoOpen || moreOpen;
  const hideTable = overlay || !!(view.phase === 'ended' && view.result);
  return (
    <TableClock table={table} receivedAt={receivedAt} online={game.status === 'online'}>
      <Felt>
      <View aria-hidden={hideTable} pointerEvents={hideTable ? 'none' : 'auto'} accessibilityElementsHidden={hideTable} importantForAccessibility={hideTable ? 'no-hide-descendants' : 'auto'}
        style={[styles.stage, { width, height, transform: [{ scale }] }]}>
      {lesson?.coach}
      {/* Lessons have their own header, with no live-game controls. */}
      {!(lesson && portrait) && (
        <View style={[styles.topRow, portrait && styles.topRowPortrait]}>
          {!lesson && (
            <View style={styles.menu}>
              {!compactMenu && leaveButton()}
              <Btn label={T.autoPlay} disabled={locked} selected={table.autoPlay} primary={table.autoPlay} onPress={() => game.setAutoPlay(!table.autoPlay)} />
              {view.phase !== 'ended' && chatButton}
              {compactMenu ? <Btn icon={Ellipsis} iconOnly label={T.moreActions} expanded={moreOpen} primary={moreOpen} onPress={() => setMoreOpen(!moreOpen)} /> : menuExtras()}
            </View>
          )}
          {!portrait && (
            <View style={styles.topSeat} onLayout={(e) => setTopSeatWidth(e.nativeEvent.layout.width)}>
              {opponent(2)}
            </View>
          )}
          {!lesson && (
            <View style={[styles.stake, portrait && styles.stakePortrait]}>
              <Text style={styles.handInfo}>
                {T.modeName(view.ruleSet.xueliu)} · {T.hand(table.handIndex, table.handsPerGame)}
              </Text>
              <Text style={styles.handInfo}>
                {tableName(table.stake)}
                {table.stake.kind === 'friend' && table.stake.inviteCode ? ` ${T.inviteCode} ${table.stake.inviteCode}` : ''} · {table.stake.multiplier ? T.baseScoreN(table.stake.baseScore) : T.noCoins}
              </Text>
              {table.stake.multiplier > 0 && <Text style={styles.coinLine}>{T.gameCoins(gameCoins)}</Text>}
            </View>
          )}
        </View>
      )}

      {!inTutorial && table.seats.some((s) => !s.isHuman) && <AiNotice />}
      {/* Portrait: left, opposite and right player along the top, each in its own corner */}
      {portrait && (
        <View style={styles.topSeatsPortrait}>
          {opponent(3)}
          {opponent(2)}
          {opponent(1)}
        </View>
      )}

      {/* Middle: side players and the four ponds around the centre */}
      <View style={styles.middle} onLayout={({ nativeEvent: { layout } }) => {
        const { width, height } = layout;
        setMiddleSize(prev => prev?.width === width && prev.height === height ? prev : { width, height });
      }}>
        {!portrait && opponent(3)}
        <View style={styles.center}>
          <View key={table.gameId + ':' + table.handIndex} onLayout={(e) => setPondHeight(e.nativeEvent.layout.height)} style={[styles.ponds, { transform: [{ scale: pondScale }] }]}>
            <Pond side={2} discards={view.players[seatAt(2)].discards} tileWidth={pondTile} perLine={pondRow} lastDiscard={marked(seatAt(2))} />
            <View style={styles.centerRow}>
              <Pond side={3} discards={view.players[seatAt(3)].discards} tileWidth={pondTile} perLine={pondColumn} lastDiscard={marked(seatAt(3))} />
              <Compass
                winds={([0, 1, 2, 3] as Side[]).map(windOf)}
                active={activeSeat !== null ? sideOf(activeSeat) : null}
                wallCount={`${T.wall} ${view.wallCount}`}
              />
              <Pond side={1} discards={view.players[seatAt(1)].discards} tileWidth={pondTile} perLine={pondColumn} lastDiscard={marked(seatAt(1))} />
            </View>
            <Pond side={0} discards={me.discards} tileWidth={pondTile} perLine={pondRow} lastDiscard={marked(view.seat)} />
          </View>
        </View>
        {!portrait && opponent(1)}
        {/* Keep the discard beside the compass, outside the speech lanes. */}
        {spotlight && middleSize && (
          <PopIn key={`spot${spotlight.id}`} pointerEvents="none" from={1.06}
            style={[styles.spotlight, { left: middleSize.width / 2 + (spotlight.side === 1 || spotlight.side === 2 ? 56 : -56 - DISCARD_WIDTH) }]}>
            <Tile tile={spotlight.tile} width={Math.round(smallTile * 1.5)} highlighted />
            <Text numberOfLines={2} style={styles.spotlightText}>{T.discardedBy(table.seats[spotlight.seat].name)}</Text>
          </PopIn>
        )}
        {!inTutorial && middleSize && (
          <SpeechBubbles
            chat={chat}
            catalog={game.catalog}
            area={middleSize}
            onOpen={() => showChat(true)}
            seats={table.seats}
            mySeat={table.mySeat}
            reported={game.reported}
            onReport={game.reportLine}
          />
        )}
      </View>

      {/* Bottom: my seat */}
      <View style={styles.bottom}>
        {!explaining && (
          <View style={styles.bottomBar}>
            <View style={styles.insights}>
              <HandWarnings view={view} />
              <InsightPanel view={view} focus={focusTile} tileWidth={Math.max(17, Math.round(handTile * 0.55))} />
            </View>
            <View style={styles.actions}>
              {tipId && <CoachTip key={tipId} id={tipId} river={view.ruleSet.xueliu}
                right={fan && !portrait && !inlineClaims ? fan.width + 8 : 0} bottom={fan && portrait ? fan.height + 8 : 0} />}
              {!table.autoPlay && <TimeoutWarning />}
              {table.waitingForPlayers ? (
                <View style={styles.banner}><Text accessibilityLiveRegion="polite" style={styles.bannerText}>{T.friend.restoring}</Text></View>
              ) : !table.autoPlay && (
                <ActionBar
                  locked={locked}
                  inlineClaims={inlineClaims}
                  view={view}
                  selectedTiles={selected.map((s) => s.tile)}
                  tileWidth={handTile}
                  onAct={manualAction}
                  onHint={lesson?.showHint ?? onHint}
                  claimHint={claimHint?.decision === decision ? claimHint.action : null}
                  nameOf={(seat) => table.seats[seat].name}
                />
              )}
              {/* Takes the action buttons' place while auto-playing, beside the waits rather than over them. Once I've won at 血战 the hand goes on without me, so 托管 no longer matters (and the skip button takes that spot) */}
              {!table.waitingForPlayers && table.autoPlay && !(iWon && !view.ruleSet.xueliu) && (
                <Pressable accessibilityRole="button" disabled={locked} style={styles.banner} onPress={() => game.setAutoPlay(false)}>
                  <Text style={styles.bannerText}>{T.autoPlayOn}</Text>
                </Pressable>
              )}
              {/* After my win (血战) the others play on; this bar is free, so the shortcut to the results sits here, off the ponds */}
              {iWon && view.phase === 'play' && !table.fastForward && !friendTable && !view.ruleSet.xueliu && (
                <Btn label={T.skipToResults} disabled={locked} primary onPress={game.skipToResults} />
              )}
            </View>
          </View>
        )}
        <View style={[styles.myRow, portrait && styles.myRowPortrait, !portrait && !explaining && readyAfter.length > 0 && { paddingTop: 16 }]}>
          <View style={[styles.mySeatRow, portrait && styles.mySeatRowPortrait]}>
          <View style={styles.mySeat}>
            <SeatCard
              info={table.seats[view.seat]}
              score={scoreOf(view.seat)}
              voidSuit={me.voidSuit}
              dealer={view.dealer === view.seat}
              active={activeSeat === view.seat}
              win={me.won}
              winCount={me.winCount}
              handCount={me.handCount}
            />
          </View>
          <Melds melds={me.melds} tileWidth={Math.round(handTile * 0.75)} />
          </View>
          <View pointerEvents={explaining ? 'none' : 'auto'} accessibilityElementsHidden={!!explaining} importantForAccessibility={explaining ? 'no-hide-descendants' : 'auto'}>
          <PlayerHand
            hand={me.hand ?? []}
            drawn={drawn}
            voidSuit={me.voidSuit}
            tileWidth={handTile}
            // 血流成河 winners still play (their locked hand throws what it draws unless it wins again).
            handKey={handKey}
            locked={locked || table.autoPlay || !!explaining}
            swapSuits={view.legal.swapSuits}
            discardable={table.autoPlay || (iWon && !view.ruleSet.xueliu) ? null : (view.legal.discard ?? null)}
            selected={selected.map((s) => s.key)}
            onSelect={onSelect}
            onDiscard={onDiscard}
            onHover={setHovered}
            magnify={portrait || handTile < 36}
            kongable={table.autoPlay ? [] : (view.legal.selfKong ?? [])}
            // The swapped-in tiles stay marked through 定缺 and until the first discard.
            received={view.phase === 'dingque' || (view.phase === 'play' && me.discards.length === 0) ? (view.swapReceived ?? []) : []}
            readyAfter={explaining ? [] : readyAfter}
          />
          </View>
        </View>
      </View>


      {callouts.map((c) => (
        <PopIn key={c.id} pointerEvents="none" from={0.86} style={[styles.callout, c.win && styles.calloutWin, CALLOUT_POSITION[c.side]]}>
          <Text style={[styles.calloutText, c.win && styles.calloutWinText]}>{c.text}</Text>
        </PopIn>
      ))}

      </View>

      {view.phase === 'ended' && view.result && (
        <ResultPanel key={table.handIndex} hidden={overlay} locked={locked}
          chatButton={chatButton}
          table={table}
          result={view.result}
          gameCoins={gameCoins}
          rank={table.gameOver ? (game.lastRank?.gameId === table.gameId ? game.lastRank : table.rankResult ?? null) : null}
          committedAt={game.commitments[`${table.gameId}:${table.handIndex}`] ?? null}
          handCoins={
            game.lastWallet && game.lastWallet.gameId === table.gameId && game.lastWallet.handIndex === table.handIndex
              ? game.lastWallet.amount : table.handCoins ?? (view.result.deltas[view.seat] === 0 ? 0 : null)
          }
          onNextHand={game.nextHand}
          onNewGame={onNewGame}
          onHome={game.leaveGame}
        />
      )}

      {chatOpen && (
        <View style={styles.chatLayer} accessibilityViewIsModal onAccessibilityEscape={() => showChat(false)}>
          <ChatPanel
            chat={chat}
            catalog={game.catalog}
            seats={table.seats}
            mySeat={view.seat}
            onSend={game.sendChat}
            onQuickPhrase={game.sendQuickPhrase}
            onSticker={game.sendSticker}
            onReport={game.reportLine}
            reported={game.reported}
            onBlock={game.blockPlayer}
            onClose={() => showChat(false)}
            banter={game.banterLevel}
            onBanter={game.setBanter}
          />
        </View>
      )}

      {trackerOpen && <TileTracker view={view} onClose={() => setTrackerOpen(false)} />}
      {autoOpen && <AutoMenu auto={auto} onClose={() => setAutoOpen(false)} />}
      {moreOpen && (
        <View style={styles.autoBackdrop} accessibilityViewIsModal onAccessibilityEscape={closeMore}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={T.close} onPress={closeMore} accessibilityRole="button" />
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={[styles.autoMenu, styles.moreMenu]}>
            {menuExtras(closeMore)}
            {leaveButton(closeMore)}
          </ScrollView>
        </View>
      )}

      {confirmLeave && (
        <LeaveDialog
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => {
            setConfirmLeave(false);
            game.leaveGame();
          }}
        />
      )}
      </Felt>
    </TableClock>
  );
}

function TimeoutWarning() {
  const seconds = useSeconds('turn');
  if (seconds === null || seconds > 5) return null;
  return (
    <PopIn from={1.06} style={styles.warning}>
      <Text style={styles.warningText}>⏰ {T.timeoutWarning(seconds)}</Text>
    </PopIn>
  );
}

/** Rendered inside the table's Felt, whose inset the overlay edges depend on. */
function LeaveDialog({ onCancel, onConfirm }: { onCancel(): void; onConfirm(): void }) {
  return (
    <Sheet title={T.leaveConfirmTitle} width={380} footer={
      <View style={styles.modalButtons}>
        <Btn label={T.cancel} onPress={onCancel} />
        <Btn label={T.leave} danger onPress={onConfirm} />
      </View>
    }>
      <Text style={styles.modalBody}>{T.leaveConfirmBody}</Text>
    </Sheet>
  );
}

/** The three shortcut switches, dropped down under the menu. */
function AutoMenu({ auto, onClose }: { auto: AutoSettings; onClose(): void }) {
  const row = (key: keyof AutoSettings, label: string) => (
    <View style={styles.autoRow}>
      <Switch {...switchColors} accessibilityLabel={label} value={auto[key]} onValueChange={(v) => updateAutoSettings({ [key]: v })} />
      <Text accessible={false} importantForAccessibility="no" style={styles.autoLabel}>{label}</Text>
    </View>
  );
  return (
    <View style={styles.autoBackdrop} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={T.close} onPress={onClose} accessibilityRole="button" />
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={styles.autoMenu}>
        {row('win', T.autoWin)}
        {row('noClaims', T.autoNoClaims)}
        {row('tsumogiri', T.autoTsumogiri)}
      </ScrollView>
    </View>
  );
}

/** Which first-time tip fits the decision in front of the player, if any. */
function tipFor(view: HandView): TipId | null {
  const legal = view.legal;
  const me = view.players[view.seat];
  if (legal.swapSuits) return 'swap';
  if (legal.dingque) return 'dingque';
  const stage = view.stage;
  if ((stage.kind === 'claim' || stage.kind === 'robKong') && stage.myOptions && !stage.responded) return legal.hu ? 'win' : 'claim';
  if (stage.kind === 'turn' && stage.seat === view.seat && legal.discard) {
    if (legal.zimo) return 'win';
    const hand = me.hand ?? [];
    const voidFirst = me.voidSuit !== null && legal.discard.every((t) => suitOf(t) === me.voidSuit) && hand.some((t) => suitOf(t) !== me.voidSuit);
    return voidFirst ? 'voidFirst' : 'discard';
  }
  return null;
}

/** A first-time coaching card above the hand; counts as seen once dismissed or once its moment has passed. */
function CoachTip({ id, river, right, bottom }: { id: TipId; river: boolean; right: number; bottom: number }) {
  useEffect(() => () => markTipSeen(id), [id]);
  return (
    <PopIn style={[styles.tip, { marginRight: right, marginBottom: bottom }]}>
      <Text style={styles.tipText}>💡 {T.tips[id === 'win' && river ? 'riverWin' : id]}</Text>
      <Btn label={T.tips.gotIt} onPress={() => markTipSeen(id)} />
    </PopIn>
  );
}

/**
 * Short-lived table moments: "碰! / 杠! / 胡!" bubbles next to the seat that acted,
 * and a spotlight on the latest discard (kept up while others may still claim it).
 */
function useTableMoments(events: TimedEvent[], sideOf: (seat: Seat) => Side, view: HandView): { callouts: Callout[]; spotlight: Spotlight | null } {
  const [now, setNow] = useState(() => Date.now());
  const shownFor = (e: GameEvent) => (e.type === 'discard' ? SPOTLIGHT_MS : e.type === 'win' ? WIN_CALLOUT_MS : CALLOUT_MS);
  const fresh = events.filter((e) => e.at + shownFor(e.event) > now && (e.event.type === 'discard' || calloutText(e.event) !== null));
  const nextExpiry = fresh.length ? Math.min(...fresh.map((e) => e.at + shownFor(e.event))) : null;

  useEffect(() => {
    if (nextExpiry === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry - Date.now()) + 20);
    return () => clearTimeout(timer);
  }, [nextExpiry]);

  const callouts = fresh
    .filter((e) => e.event.type !== 'discard')
    .map(({ id, event }) => {
      const seat = event.type === 'win' ? event.win.seat : (event as { seat: Seat }).seat;
      return { id, side: sideOf(seat), text: calloutText(event)!, win: event.type === 'win' };
    });

  // Only the newest discard, and only until the next action, unless the claim window is still open.
  let last: TimedEvent | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const { type } = events[i].event;
    if (type === 'discard' || type === 'draw' || type === 'pong' || type === 'kong') {
      last = events[i];
      break;
    }
  }
  let spotlight: Spotlight | null = null;
  if (last?.event.type === 'discard') {
    const claimOpen = view.stage.kind === 'claim' && view.stage.discarder === last.event.seat;
    if (claimOpen || last.at + SPOTLIGHT_MS > now) {
      spotlight = { id: last.id, side: sideOf(last.event.seat), seat: last.event.seat, tile: last.event.tile };
    }
  }
  return { callouts, spotlight };
}

const CALLOUT_MS = 1300;
const WIN_CALLOUT_MS = 2400;
const SPOTLIGHT_MS = 1500;

function calloutText(e: GameEvent): string | null {
  switch (e.type) {
    case 'pong':
      return `${T.pong}!`;
    case 'kong':
      return `${T.kong}!`;
    case 'kongRobbed':
      return T.robbed;
    case 'win':
      return e.win.selfDraw ? `${T.zimo}!` : `${T.hu}!`;
    default:
      return null;
  }
}

/** Screen size the table is laid out at; bigger screens scale it up. Roomier than a phone so desktops don't feel cramped. */
const LANDSCAPE_DESIGN = { width: 1200, height: 560 };
/** Portrait: a tall phone; taller screens get the same layout scaled up. */
const PORTRAIT_DESIGN = { width: 430, height: 860 };
/** Discards per line: across for the top and bottom ponds, down for the side ponds (about the compass's height). */
const POND_ROW = 12;
const POND_COLUMN = 5;
/** Portrait: every pond holds 9 per line, so a typical hand's discards (up to ~18) fit in two lines. */
const POND_LINE_PORTRAIT = 9;
const COMPASS_SIZE = 112;

/**
 * The largest pond tile that fits the portrait middle area with two full lines in every pond:
 * top and bottom ponds two rows of 9 across, side ponds two columns of 9 (rotated) beside the compass.
 */
function portraitPondTile({ width, height }: { width: number; height: number }, min: number): number {
  const margin = 2; // Tile margin on each side
  const across = (width - 16) / POND_LINE_PORTRAIT - 2 * margin;
  const besideCompass = (width - COMPASS_SIZE - 24 - 8 * margin) / (4 * TILE_RATIO);
  const tall = (height - 16 - 8 * margin - POND_LINE_PORTRAIT * 2 * margin) / (4 * TILE_RATIO + POND_LINE_PORTRAIT);
  return Math.max(min, Math.min(34, Math.floor(Math.min(across, besideCompass, tall))));
}
/** Narrower than this, landscape folds 静音 / 记牌 / 自动 / 离开 into the ⋯ menu like portrait; English needs about this much for the opposite seat and its melds to clear the hand info. */
const COMPACT_MENU_WIDTH = 1200;
/** Room the opposite player's card takes beside their face-down row (landscape), until the card has been measured. */
const TOP_CARD_ROOM = 200;
/** Clear space kept between that card and the row. */
const TOP_CARD_GAP = 16;
/** Face-down tiles narrower than this read as dots: leave the row out instead. */
const MIN_BACK_TILE = 10;
/** Room kept for my seat card left of the hand. */
const MY_SEAT_WIDTH = 190;

const CALLOUT_POSITION = {
  0: { bottom: '32%', alignSelf: 'center' },
  1: { right: '24%', top: '40%' },
  2: { top: '18%', alignSelf: 'center' },
  3: { left: '24%', top: '40%' },
} as const;

const AI_NOTICE_KEY = 'mahjong.aiNoticeSeen';

/** Shown once per install, at the first table: the opponents and their words are AI (Appendix D.4). */
function AiNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(AI_NOTICE_KEY).then(
      (seen) => setShow(!seen),
      () => setShow(true),
    );
  }, []);
  if (!show) return null;
  const dismiss = () => {
    setShow(false);
    void AsyncStorage.setItem(AI_NOTICE_KEY, '1').catch(() => undefined);
  };
  return (
    <View style={styles.aiNotice} accessibilityRole="alert">
      <Text style={styles.aiNoticeText}>{T.aiNotice}</Text>
      <Pressable onPress={dismiss} accessibilityRole="button" hitSlop={8}>
        <Text style={styles.aiNoticeOk}>{T.aiNoticeOk}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // userSelect: keep swipes on web from selecting tile text.
  stage: { paddingHorizontal: 12, paddingVertical: 6, userSelect: 'none', transformOrigin: 'top left' },
  sideSeat: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  emptySeat: { minWidth: 1 },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', minHeight: 48 },
  menu: { flexDirection: 'row', gap: 6, flexShrink: 0 },
  topSeat: { flex: 1, alignItems: 'center', minWidth: 0 },
  topRowPortrait: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  moreMenu: { alignSelf: 'flex-start', alignItems: 'stretch' },
  stakePortrait: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, marginTop: 0, alignSelf: 'flex-start' },
  topSeatsPortrait: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 4 },
  handInfo: { color: colors.subtle, fontSize: 12 },
  stake: { alignItems: 'flex-end', marginTop: 4, flexShrink: 0 },
  coinLine: { color: colors.highlight, fontSize: 12, fontWeight: '700' },
  middle: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  opponent: { alignItems: 'center', gap: 4 },
  row: { flexDirection: 'row', gap: 8 },
  column: { flexDirection: 'column', maxWidth: 170 },
  revealed: { flexDirection: 'row', flexWrap: 'wrap', maxWidth: 260 },
  shrink: { flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  ponds: { alignItems: 'center', gap: 4 },
  centerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bottom: { gap: 4 },
  autoBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, paddingTop: 54, paddingHorizontal: 12 },
  autoMenu: { alignSelf: 'flex-start', backgroundColor: 'rgba(10,40,26,0.95)', borderRadius: 14, padding: 12, gap: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  autoRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  autoLabel: { color: colors.subtle, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  insights: { gap: 4, flexShrink: 1 },
  // Long waits and a wide action row can't share a line on a phone: the actions move up, over the waits, rather than squeezing into a sliver.
  bottomBar: { flexDirection: 'row', flexWrap: 'wrap-reverse', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10, minHeight: 48 },
  actions: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', maxWidth: '100%', alignItems: 'flex-end', justifyContent: 'flex-end', gap: 6 },
  warning: { backgroundColor: colors.danger, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4 },
  warningText: { color: '#fff', fontSize: 14, fontWeight: '900', fontVariant: ['tabular-nums'] },
  tip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: 560,
    backgroundColor: colors.light,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.gold,
    paddingVertical: 6,
    paddingLeft: 12,
    paddingRight: 6,
  },
  tipText: { flexShrink: 1, color: colors.body, fontSize: 14, fontWeight: '700' },
  myRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  myRowPortrait: { flexDirection: 'column', alignItems: 'center', gap: 4, marginHorizontal: -8 },
  mySeatRowPortrait: { alignSelf: 'flex-start', marginHorizontal: 8, flexWrap: 'wrap', flexShrink: 1 },
  mySeatRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, flexShrink: 0 },
  mySeat: { maxWidth: MY_SEAT_WIDTH - 10, flexShrink: 0 },
  callout: {
    position: 'absolute',
    backgroundColor: 'rgba(183,28,28,0.92)',
    paddingHorizontal: 18,
    paddingVertical: 6,
    borderRadius: 18,
  },
  calloutText: { color: '#fff', fontSize: 26, fontWeight: '900' },
  calloutWin: {
    backgroundColor: '#ffb300',
    borderWidth: 3,
    borderColor: '#fff3c4',
    paddingHorizontal: 26,
    paddingVertical: 8,
    borderRadius: 26,
    shadowColor: colors.gold,
    shadowOpacity: 0.9,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    elevation: 12,
  },
  calloutWinText: { color: '#5d1a00', fontSize: 40 },
  spotlight: {
    position: 'absolute',
    alignSelf: 'center',
    width: DISCARD_WIDTH,
    alignItems: 'center',
    gap: 4,
    padding: 4,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  spotlightText: { color: colors.highlight, fontSize: 12, fontWeight: '800' },
  aiNotice: {
    marginVertical: 2,
    alignSelf: 'center',
    maxWidth: 520,
    marginHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(0,0,0,0.82)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  aiNoticeText: { color: '#fff', fontSize: 13, flexShrink: 1 },
  aiNoticeOk: { color: colors.highlight, fontSize: 14, fontWeight: '700' },
  banner: {
    backgroundColor: 'rgba(0,0,0,0.72)',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 22,
  },
  bannerText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  chatLayer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  modalBody: { color: '#374d44', fontSize: 15, lineHeight: 23 },
  modalButtons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10 },
});

/** The tiles an expert would swap away, as hand items (empty outside the swap decision). */
function swapSuggestion(view: HandView, hand: TileKind[], drawn: TileKind | null, voidSuit: Suit | null): HandTile[] {
  if (!view.swapSelection && !view.legal.swapSuits?.length) return [];
  const pick = view.swapSelection ? [...view.swapSelection] : chooseSwap(view, 'expert', () => 0.5);
  const arranged = arrangeHand(hand, drawn, voidSuit);
  const items = arranged.drawn ? [...arranged.main, arranged.drawn] : arranged.main;
  return items.filter((item) => {
    const i = pick.indexOf(item.tile);
    if (i < 0) return false;
    pick.splice(i, 1);
    return true;
  });
}
