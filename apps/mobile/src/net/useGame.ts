/**
 * Connection to the authoritative game server. The client only renders the
 * server's per-seat view and sends intents; it never decides game outcomes.
 */
import type { Action, GameEvent, Seat } from '@mahjong/engine';
import {
  type AccountSummary,
  type AiLevel,
  type BanterLevel,
  type ChatCatalog,
  type ChatEntry,
  type ChatRejection,
  type ClientMessage,
  type DistributiveOmit,
  type GameOptions,
  type GameSummary,
  type RankResult,
  type FriendRoomInfo,
  type FriendRoomRejection,
  type EarnedReward,
  type ErrorCode,
  type StartRejection,
  type StickerId,
  type TableSnapshot,
} from '@mahjong/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { openSession, type ConnectionStatus } from './connection';

export type { ConnectionStatus } from './connection';

function tableKey(table: TableSnapshot | null) {
  return table ? `${table.gameId}:${table.handIndex}:${table.view.version}` : null;
}

/** A chat entry plus when it arrived on this device (0 = history from a snapshot). */
export interface LocalChatEntry extends ChatEntry {
  localAt: number;
}

export interface TimedEvent {
  id: number;
  at: number;
  event: GameEvent;
}

function mergeAccount(previous: AccountSummary | null, incoming: AccountSummary): AccountSummary {
  if (!previous) return incoming;
  if (!incoming || previous.playerId !== incoming.playerId) return previous;
  return {
    ...incoming,
    // A stale response cannot undo an in-place guest upgrade.
    providers: [...new Set([...(previous.providers ?? []), ...(incoming.providers ?? [])])],
    isGuest: previous.isGuest && incoming.isGuest,
    ...(!previous.isGuest && incoming.isGuest ? { realName: previous.realName, playLimit: previous.playLimit } : {}),
    ...((previous.ledgerId ?? 0) > (incoming.ledgerId ?? 0)
      ? { balance: previous.balance, ledgerId: previous.ledgerId, reward: previous.reward } : {}),
    ...((previous.rankVersion ?? 0) > (incoming.rankVersion ?? 0)
      ? { rank: previous.rank, rankVersion: previous.rankVersion } : {}),
    gamesPlayed: Math.max(previous.gamesPlayed ?? 0, incoming.gamesPlayed ?? 0),
  };
}

function walletUpdate(account: AccountSummary | null, { balance, ledgerId }: { balance: number; ledgerId?: number }) {
  if (!account || (ledgerId !== undefined && ledgerId < (account.ledgerId ?? 0))) return account;
  return { ...account, balance, ledgerId };
}

export interface GameState {
  handsPlayed?: number;
  status: ConnectionStatus;
  waiting: boolean;
  playerId: string | null;
  table: TableSnapshot | null;
  /** Local clock time when `table` arrived (for the countdown). */
  receivedAt: number;
  /** Recent events with an increasing id and arrival time, for callouts and sounds. */
  events: TimedEvent[];
  error: { code: ErrorCode; at: number } | null;
  /** Table chat, oldest first. */
  chat: LocalChatEntry[];
  catalog: ChatCatalog | null;
  banterLevel: BanterLevel;
  chatRejected: { reason: ChatRejection; at: number } | null;
  account: AccountSummary | null;
  /** Latest coin settlement of a hand. */
  lastWallet: { amount: number; requested: number; handIndex: number; gameTotal: number; gameId: string | null } | null;
  /** Rank change after the last ranked game. */
  lastRank: RankResult | null;
  /** Deal commitment as first received for each hand ("gameId:handIndex"), before any reveal. */
  commitments: Record<string, string>;
  startRejected: { reason: StartRejection; detail?: string; at: number } | null;
  /** The friend-room waiting room this player is in. */
  friendRoom: FriendRoomInfo | null;
  friendRoomRejected: { reason: FriendRoomRejection; detail?: string; at: number } | null;
  /** Result of a game that finished while the player was away (PRD §14.1). */
  pendingResult: GameSummary | null;
  /** Result of the game just finished. */
  gameSummary: GameSummary | null;
  notice: { kind: 'minorTimeLimit' | 'guestTrialOver'; endsAt: number; at: number } | null;
  /** Task / achievement rewards just paid automatically. */
  rewards: { items: EarnedReward[]; at: number } | null;
  /** Ids of lines (AI, or another player's) this player reported. */
  reported: number[];
  /** Seats at this table whose player this player blocked: their lines are hidden. */
  blocked: Seat[];
  /** Why the server last took the player out of a game, if not by choice. */
  leftReason: 'minorTimeLimit' | 'guestTrialOver' | null;
}

export interface GameApi extends GameState {
  retryConnection(): void;
  startGame(options?: GameOptions): void;
  act(action: DistributiveOmit<Action, 'seat'>): void;
  setAutoPlay(on: boolean): void;
  setFastPace(on: boolean): void;
  createFriendRoom(handsPerGame: number, xueliu: boolean, aiLevel: AiLevel | null): void;
  joinFriendRoom(code: string): void;
  leaveFriendRoom(): void;
  startFriendRoom(fillWithAi: boolean, memberIds: string[]): void;
  skipToResults(): void;
  nextHand(): void;
  leaveGame(): void;
  clearError(): void;
  sendChat(text: string, target: Seat | 'table'): void;
  sendQuickPhrase(id: string): void;
  sendSticker(id: StickerId): void;
  setBanter(level: BanterLevel): void;
  /** Report an AI line as inappropriate (Appendix C). */
  reportLine(entryId: number): void;
  blockPlayer(seat: Seat): void;
  /** Replace the account after an HTTP update (profile, reward, real-name…). */
  setAccount(account: AccountSummary): void;
  dismissPendingResult(): void;
  dismissGameSummary(): void;
}

const MAX_EVENTS = 30;

/**
 * @param token session token; no connection is made while it is null.
 * @param onUnauthorized called when the server rejects the session.
 */
export function useGame(token: string | null, onUnauthorized: () => void): GameApi {
  const unauthorized = useRef(onUnauthorized);
  useEffect(() => {
    unauthorized.current = onUnauthorized;
  }, [onUnauthorized]);
  const [state, setState] = useState<GameState>(initialState);
  const session = useRef<ReturnType<typeof openSession> | null>(null);
  const tableRef = useRef<TableSnapshot | null>(null);
  const eventId = useRef(0);

  useEffect(() => {
    if (!token) return;
    let restoring = false;
    const connection = openSession(token, {
      unauthorized: () => unauthorized.current(),
      tableKey: () => tableKey(tableRef.current),
      status: (status) => setState(s => s.status === status ? s : { ...s, status }),
      waiting: (waiting) => setState(s => s.waiting === waiting ? s : { ...s, waiting }),
      receive(msg) {
        switch (msg.type) {
          case 'accountSync':
            setState((s) => s.playerId === msg.account.playerId ? { ...s, account: mergeAccount(s.account, msg.account) } : s);
            break;
          case 'welcome':
            restoring = msg.inGame;
            setState((s) => ({
              ...s,
              events: [],
              error: null,
              chat: msg.inGame ? s.chat : [],
              commitments: msg.inGame ? s.commitments : {},
              lastWallet: null,
              leftReason: null,
              playerId: msg.playerId,
              // Older servers send the waiting room separately.
              friendRoom: msg.friendRoom ?? null,
              table: msg.inGame ? s.table : null,
              catalog: msg.catalog,
              banterLevel: msg.banterLevel,
              account: mergeAccount(s.account, msg.account),
            }));
            if (!msg.inGame) tableRef.current = null;
            break;
          case 'table': {
            const previous = tableRef.current;
            const sameGame = previous?.gameId === msg.table.gameId;
            if (!restoring && sameGame && (msg.table.handIndex < previous.handIndex ||
                (msg.table.handIndex === previous.handIndex && msg.table.view.version < previous.view.version))) return;
            restoring = false;
            tableRef.current = msg.table;
            const at = Date.now();
            const events = msg.events.map((event) => ({ id: ++eventId.current, at, event }));
            setState((s) => ({
              ...s,
              table: msg.table,
              receivedAt: at,
              events: [...(sameGame && previous.handIndex === msg.table.handIndex ? s.events : []), ...events].slice(-MAX_EVENTS),
              friendRoom: null,
              chat: mergeChat(s.chat, msg.table.chat, msg.table.gameId !== s.table?.gameId, 0),
              reported: msg.table.gameId !== s.table?.gameId ? [] : s.reported,
              blocked: msg.table.gameId !== s.table?.gameId ? [] : s.blocked,
              commitments: firstCommitment(msg.table.gameId === s.table?.gameId ? s.commitments : {}, msg.table),
            }));
            break;
          }
          case 'left':
            tableRef.current = null;
            setState((s) => ({
              ...s,
              table: null,
              events: [],
              chat: [],
              commitments: {},
              leftReason: msg.reason === 'minorTimeLimit' || msg.reason === 'guestTrialOver' ? msg.reason : null,
            }));
            break;
          case 'rewards':
            setState((s) => ({
              ...s,
              rewards: { items: msg.items, at: Date.now() },
              account: walletUpdate(s.account, msg),
            }));
            break;
          case 'progress':
            setState((s) => ({
              ...s,
              handsPlayed: Math.max(s.handsPlayed ?? 0, msg.handsPlayed),
              account: s.account ? { ...s.account, gamesPlayed: Math.max(s.account.gamesPlayed, msg.gamesPlayed) } : null,
            }));
            break;
          case 'rank':
            setState((s) => (msg.rankVersion ?? 0) < (s.account?.rankVersion ?? 0) ? s : ({
              ...s, lastRank: msg.result,
              account: s.account ? { ...s.account, rank: msg.result.after, rankVersion: msg.rankVersion } : null,
            }));
            break;
          case 'wallet':
            setState((s) => ({
              ...s,
              account: walletUpdate(s.account, msg),
              // Old servers omitted the game ID. A late payout still updates the account,
              // but must not replace the active game's settlement.
              lastWallet: msg.change && (!msg.change.gameId || msg.change.gameId === s.table?.gameId) &&
                (!s.table || msg.change.handIndex >= s.table.handIndex)
                ? { ...msg.change, gameId: msg.change.gameId ?? s.table?.gameId ?? null }
                : s.lastWallet,
            }));
            break;
          case 'friendRoom':
            setState((s) => ({ ...s, friendRoom: msg.room }));
            break;
          case 'friendRoomRejected':
            setState((s) => ({ ...s, friendRoomRejected: { reason: msg.reason, detail: msg.detail, at: Date.now() } }));
            break;
          case 'startRejected':
            setState((s) => ({ ...s, startRejected: { reason: msg.reason, detail: msg.detail, at: Date.now() } }));
            break;
          case 'pendingResult':
            setState((s) => ({ ...s, pendingResult: msg.summary }));
            break;
          case 'gameSummary':
            setState((s) => ({ ...s, gameSummary: msg.summary }));
            break;
          case 'notice':
            setState((s) => ({ ...s, notice: { kind: msg.kind, endsAt: msg.endsAt, at: Date.now() } }));
            break;
          case 'chat':
            setState((s) => ({ ...s, chat: mergeChat(s.chat, [msg.entry], false, Date.now()) }));
            break;
          case 'chatRejected':
            setState((s) => ({ ...s, chatRejected: { reason: msg.reason, at: Date.now() } }));
            break;
          case 'banter':
            setState((s) => ({ ...s, banterLevel: msg.level }));
            break;
          case 'lineReported':
            setState((s) => ({ ...s, reported: [...s.reported, msg.entryId] }));
            break;
          case 'playerBlocked':
            setState((s) => ({ ...s, blocked: [...s.blocked, msg.seat] }));
            break;
          case 'error':
            setState((s) => ({ ...s, error: { code: msg.code, at: Date.now() } }));
            break;
        }
      },
    });
    session.current = connection;
    return () => {
      connection.dispose();
      session.current = null;
      // A reconnect keeps the same effect. Signing out ends the entire session.
      tableRef.current = null;
      setState(initialState());
    };
  }, [token]);

  const send = useCallback((m: ClientMessage) => {
    session.current?.send(m);
  }, []);
  const renderedKey = tableKey(state.table);
  // A result button can still release after the next hand has already arrived.
  const sendForView = useCallback((message: ClientMessage) => {
    if (tableKey(tableRef.current) === renderedKey) send(message);
  }, [renderedKey, send]);

  return {
    ...state,
    retryConnection: useCallback(() => session.current?.retry(), []),
    startGame: useCallback((options) => sendForView({ type: 'startGame', options }), [sendForView]),
    act: useCallback(
      (action) => {
        const table = tableRef.current;
        // A delayed tap must never inherit a newer decision's version.
        if (table && tableKey(table) === renderedKey) {
          send({ type: 'action', action, version: table.view.version, gameId: table.gameId, handIndex: table.handIndex });
        }
      },
      [send, renderedKey],
    ),
    setAutoPlay: useCallback((on) => send({ type: 'setAutoPlay', on }), [send]),
    setFastPace: useCallback((on) => send({ type: 'setFastPace', on }), [send]),
    createFriendRoom: useCallback((handsPerGame, xueliu, aiLevel) => send({ type: 'createFriendRoom', handsPerGame, xueliu, ...(aiLevel ? { aiLevel } : {}) }), [send]),
    joinFriendRoom: useCallback((code) => send({ type: 'joinFriendRoom', code }), [send]),
    leaveFriendRoom: useCallback(() => send({ type: 'leaveFriendRoom' }), [send]),
    startFriendRoom: useCallback((fillWithAi, memberIds) => send({ type: 'startFriendRoom', fillWithAi, memberIds }), [send]),
    skipToResults: useCallback(() => sendForView({ type: 'skipToResults' }), [sendForView]),
    nextHand: useCallback(() => sendForView({ type: 'nextHand' }), [sendForView]),
    leaveGame: useCallback(() => send({ type: 'leaveGame' }), [send]),
    clearError: useCallback(() => setState((s) => ({ ...s, error: null })), []),
    sendChat: useCallback((text, target) => send({ type: 'chat', text, target }), [send]),
    sendQuickPhrase: useCallback((id) => send({ type: 'quickPhrase', id }), [send]),
    sendSticker: useCallback((id) => send({ type: 'sticker', id }), [send]),
    setBanter: useCallback((level) => send({ type: 'setBanter', level }), [send]),
    reportLine: useCallback((entryId) => send({ type: 'reportLine', entryId }), [send]),
    blockPlayer: useCallback((seat) => send({ type: 'blockPlayer', seat }), [send]),
    setAccount: useCallback((account) => setState((s) => s.playerId === account.playerId ? { ...s, account: mergeAccount(s.account, account), banterLevel: account.banterLevel } : s), []),
    dismissPendingResult: useCallback(() => setState((s) => ({ ...s, pendingResult: null })), []),
    dismissGameSummary: useCallback(() => setState((s) => ({ ...s, gameSummary: null })), []),
  };
}

const MAX_CHAT = 60;

/** Merges chat entries by id (snapshots resend recent history after reconnects). */
function mergeChat(current: LocalChatEntry[], incoming: ChatEntry[], reset: boolean, localAt: number): LocalChatEntry[] {
  const byId = new Map((reset ? [] : current).map((e) => [e.id, e]));
  for (const e of incoming) if (!byId.has(e.id)) byId.set(e.id, { ...e, localAt });
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-MAX_CHAT);
}

/** Remembers the deal commitment the first time a hand is seen still unrevealed; a later change would then fail the check. */
function firstCommitment(seen: Record<string, string>, table: TableSnapshot): Record<string, string> {
  const key = `${table.gameId}:${table.handIndex}`;
  if (seen[key] || !table.deal.commitment || table.deal.seed !== null) return seen;
  return { ...seen, [key]: table.deal.commitment };
}

function initialState(): GameState {
  return {
    status: 'connecting',
    waiting: false,
    playerId: null,
    table: null,
    receivedAt: 0,
    events: [],
    error: null,
    chat: [],
    catalog: null,
    banterLevel: 'spicy',
    chatRejected: null,
    account: null,
    lastWallet: null,
    lastRank: null,
    commitments: {},
    startRejected: null,
    pendingResult: null,
    gameSummary: null,
    notice: null,
    rewards: null,
    friendRoom: null,
    friendRoomRejected: null,
    leftReason: null,
    reported: [],
    blocked: [],
  };
}
