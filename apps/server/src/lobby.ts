/** Authenticated connections, game start checks, coin settlement and room lifecycle. */
import type { Rng } from '@mahjong/ai-play';
import { BANTER_LEVELS, extractHandMemory, gameEndRivalry, selectCharacters, STICKERS, textLength, withOverrides, type Language, type Moderator, type StickerId } from '@mahjong/dialogue';
import { createRng, smallTableRules, isValidTile, type Action, type HandResult, type Seat, type Seed } from '@mahjong/engine';
import {
  AI_LEVELS,
  PROTOCOL_VERSION,
  type AccountSummary,
  type AiLevel,
  type ChatCatalog,
  type ClientMessage,
  type ErrorCode,
  type GameSummary,
  type ServerMessage,
} from '@mahjong/protocol';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { sessionFingerprint, type PlayerRow } from './accounts/accounts';
import { ChatGuard } from './chatGuard';
import type { ServerConfig } from './config';
import type { DialogueConfig } from './dialogueConfig';
import type { LlmProvider } from './llm/provider';
import { summarizeGame } from './memory/summarizer';
import { Pacer } from './pacer';
import { Room, type AiSeatSpec, type RoomCheckpoint } from './room';
import { accountSummary, checkStart, type GamePlan, type Services } from './services';
import { AlreadyClaimedError } from './economy/rewards';
import { FriendTables, type FriendTable } from './friends';
import type { HandLogStore } from './store';

export interface LobbyDeps {
  config: ServerConfig;
  dialogue: DialogueConfig;
  llm: LlmProvider;
  moderator: Moderator;
  hands: HandLogStore;
  services: Services;
  /** Seed sources; injectable for deterministic tests. */
  seed?: () => number;
  handSeed?: () => Seed;
}

/** Warning before a play-time limit ends a game (Appendix D.3). */
const LIMIT_WARNING_MS = 5 * 60_000;
/** Checkpoint writes are batched: at most one per table this often. */
const CHECKPOINT_DEBOUNCE_MS = 250;

interface SavedGame {
  tracksProgress?: boolean;
  room: RoomCheckpoint;
  plan: GamePlan;
  language?: Language;
  /** Friend rooms: each friend's plan (play limits) by seat; the checkpoint row belongs to the host. */
  guestPlans?: { seat: Seat; plan: GamePlan }[];
}

export class Lobby {
  /** Active room per player. */
  private rooms = new Map<string, Room>();
  /** Reserve the player across async account checks and AI memory loading. */
  private readonly startingSolo = new Set<string>();
  /** Play-time limit timers per player (China minors / guest trial). */
  private limitTimers = new Map<string, NodeJS.Timeout[]>();
  /** Open sockets per player, so an admin action can disconnect them. */
  private readonly sessions = new WeakMap<WebSocket, string>();
  private sockets = new Map<string, Set<WebSocket>>();
  /** Settlement work in flight (tests can await it). */
  private readonly payouts = new Map<string, Promise<void>>();
  readonly settling = new Set<Promise<void>>();
  /** Pending checkpoint writes per player. */
  private saveTimers = new Map<string, { gameId: string; timer: NodeJS.Timeout; write: () => Promise<void> }>();
  /** Checkpoint writes in flight per player; a change during a write is saved right after it. */
  private writing = new Map<string, Promise<void>>();
  /** Shutting down: rooms close but their checkpoints are kept for the next start. */
  private stopping = false;
  private rng: Rng;
  private chatGuard: ChatGuard;
  /** Shared pace for games nobody is watching. */
  private readonly pacer: Pacer;
  /** UI language per player, from their latest hello. */
  private languages = new Map<string, Language>();
  /** Friend rooms waiting for their host to start. */
  private readonly friends: FriendTables;

  constructor(private readonly deps: LobbyDeps) {
    this.rng = createRng(this.nextSeed());
    this.chatGuard = new ChatGuard(deps.dialogue.chat);
    this.pacer = new Pacer(deps.config.unattendedActionsPerSecond);
    this.friends = new FriendTables(
      (playerId, room) => this.sendToPlayer(playerId, { type: 'friendRoom', room }),
      (playerId) => (this.sockets.get(playerId)?.size ?? 0) > 0,
      () => this.rng(),
    );
  }

  /** Sends to every open socket of a player. */
  private sendToPlayer(playerId: string, message: ServerMessage): void {
    for (const socket of this.sockets.get(playerId) ?? []) if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  }

  /** Live tables and connected players, for monitoring. */
  get stats(): { tables: number; players: number } {
    const tables = new Set([...this.rooms.values()].filter((r) => !r.isClosed)).size;
    return { tables, players: [...this.sockets.values()].filter((set) => set.size > 0).length };
  }

  /** The seat a player holds in their room (the host seat outside friend rooms). */
  private seatIn(room: Room, playerId: string): Seat {
    return room.seatOf(playerId) ?? room.humanSeat;
  }

  /** Chat catalog in the player's language (quick phrases are admin-configurable, so built per request). */
  private catalogFor(language: Language): ChatCatalog {
    const en = language === 'en';
    return {
      quickPhrases: this.deps.dialogue.quickPhrases.map((q) => ({ id: q.id, text: (en && q.textEn) || q.text })),
      stickers: (Object.keys(STICKERS) as StickerId[]).map((id) => ({ id, emoji: STICKERS[id].emoji, label: en ? STICKERS[id].labelEn : STICKERS[id].label })),
    };
  }

  private languageOf(playerId: string): Language {
    return this.languages.get(playerId) ?? 'zh';
  }

  private get s(): Services {
    return this.deps.services;
  }

  roomOf(playerId: string): Room | undefined {
    return this.rooms.get(playerId);
  }

  private banterOf(player: PlayerRow) {
    return player.banter_level ?? this.deps.dialogue.defaultBanter;
  }

  syncAccount(account: AccountSummary, except?: WebSocket): void {
    for (const socket of this.sockets.get(account.playerId) ?? []) {
      if (socket !== except && socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'accountSync', account } satisfies ServerMessage));
    }
  }

  endSession(playerId: string, token: string): void {
    const fingerprint = sessionFingerprint(token);
    for (const socket of this.sockets.get(playerId) ?? []) {
      if (this.sessions.get(socket) !== fingerprint) continue;
      this.sessions.delete(socket);
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'error', code: 'unauthorized', message: 'Signed out' }));
      socket.close();
    }
  }

  handleConnection(socket: WebSocket): void {
    let identified = false;
    let welcomed = false;
    let player: PlayerRow | null = null;
    let sessionId: Promise<number | null> | null = null;
    const send = (m: ServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(m));
    };
    const fail = (code: ErrorCode, message: string) => send({ type: 'error', code, message });

    socket.on('message', async (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString());
        if (!msg || typeof msg.type !== 'string') throw new Error('missing type');
      } catch {
        fail('badMessage', 'Malformed message');
        return;
      }

      try {
        if (msg.type === 'hello') {
          if (msg.protocol !== PROTOCOL_VERSION) return fail('protocolMismatch', `Server speaks protocol ${PROTOCOL_VERSION}`);
          if (identified) return fail('badMessage', 'Open a new connection to change accounts');
          identified = true;
          const authenticated = await this.s.accounts.authenticate(msg.token);
          if (socket.readyState !== socket.OPEN) return;
          if (!authenticated) return fail('unauthorized', 'Invalid or expired session');
          player = authenticated;
          this.sessions.set(socket, sessionFingerprint(msg.token));
          // The China build talks Chinese only (Appendix D); older clients send no locale.
          const language: Language = this.s.region !== 'china' && msg.locale === 'en' ? 'en' : 'zh';
          this.languages.set(player.id, language);
          if (player.chat_suspended_until) this.chatGuard.restore(player.id, new Date(player.chat_suspended_until).getTime());
          if (!this.sockets.has(player.id)) this.sockets.set(player.id, new Set());
          this.sockets.get(player.id)!.add(socket);
          // Logout can commit while authentication is awaiting the database.
          if (!await this.s.accounts.authenticate(msg.token)) {
            this.endSession(player.id, msg.token);
            return;
          }
          if (socket.readyState !== socket.OPEN) return;
          // Play session for analytics (DAU, session length — PRD §33).
          sessionId ??= this.s.db
            .query<{ id: string }>('INSERT INTO play_sessions (player_id, started_at) VALUES ($1, $2) RETURNING id', [player.id, this.s.now()])
            .then((r) => Number(r[0].id))
            .catch(() => null);
          // The login reward arrives by itself: no button to remember to press.
          await this.payouts.get(player.id);
          if (socket.readyState !== socket.OPEN) return;
          const login = this.deps.config.autoLoginReward ? await this.payLoginReward(player.id) : null;
          const account = await accountSummary(this.s, player);
          if (socket.readyState !== socket.OPEN) return;
          const room = this.rooms.get(player.id);
          const waiting = this.friends.tableOf(player.id);
          send({
            type: 'welcome',
            playerId: player.id,
            inGame: !!room && !room.isClosed,
            banterLevel: this.banterOf(player),
            catalog: this.catalogFor(language),
            probes: true,
            ...(waiting ? { friendRoom: this.friends.info(waiting) } : {}),
            account,
          });
          welcomed = true;
          if (login) this.syncAccount(account, socket);
          if (login) send({ type: 'rewards', items: [{ kind: 'login', id: 'login', amount: login.amount }], balance: account.balance, ledgerId: account.ledgerId });
          if (room && !room.isClosed) room.attach(socket, this.seatIn(room, player.id));
          else await this.deliverPendingResult(player.id, send);
          const current = this.friends.tableOf(player.id);
          if (current) this.friends.broadcast(current);
          return;
        }
        if (!welcomed || !player || !this.sessions.has(socket)) return fail('helloRequired', 'Send hello first');
        await this.handle(msg, player, socket, send, fail);
      } catch (error) {
        console.error('Message handling failed:', error);
        fail('badMessage', 'Server error');
      }
    });

    socket.on('close', () => {
      if (!player) return;
      this.rooms.get(player.id)?.detach(socket);
      const connections = this.sockets.get(player.id);
      if (connections?.delete(socket) && !connections.size) this.releaseConnections(player.id);
      const waiting = this.friends.tableOf(player.id);
      if (waiting) this.friends.broadcast(waiting);
      void sessionId?.then(async (id) => {
        if (id !== null) await this.s.db.query('UPDATE play_sessions SET ended_at = $2 WHERE id = $1', [id, this.s.now()]).catch(() => undefined);
      });
    });
  }

  private async handle(
    msg: Exclude<ClientMessage, { type: 'hello' }>,
    player: PlayerRow,
    socket: WebSocket,
    send: (m: ServerMessage) => void,
    fail: (code: ErrorCode, message: string) => void,
  ): Promise<void> {
    const room = this.rooms.get(player.id);
    // A delayed command on a replaced socket must not affect the resumed seat.
    if (room && (msg.type === 'action' || msg.type === 'setAutoPlay' || msg.type === 'setFastPace' ||
        msg.type === 'skipToResults' || msg.type === 'nextHand' || msg.type === 'leaveGame') &&
        !room.attached(socket, this.seatIn(room, player.id))) {
      return send({ type: 'left' });
    }
    if (room?.waitingForPlayers && (msg.type === 'action' || msg.type === 'nextHand' || msg.type === 'setAutoPlay')) {
      return fail('illegalAction', 'Waiting for players to reconnect');
    }
    switch (msg.type) {
      case 'probe': {
        if (!Number.isSafeInteger(msg.id)) return fail('badMessage', 'Invalid probe');
        const seat = room && !room.isClosed ? this.seatIn(room, player.id) : undefined;
        const attached = !!room && seat !== undefined && room.attached(socket, seat);
        if (msg.refresh && attached && room) send({ type: 'table', table: room.snapshot(seat), events: [] });
        return send({ type: 'probeAck', id: msg.id, attached });
      }
      case 'startGame': {
        if (room && !room.gameOver && !room.isClosed) {
          room.attach(socket, this.seatIn(room, player.id)); // already playing: just resend the table
          return;
        }
        if (this.startingSolo.has(player.id)) return;
        this.startingSolo.add(player.id);
        try {
          this.friends.leave(player.id);
          await this.payouts.get(player.id);
          if (this.stopping || socket.readyState !== socket.OPEN) return;
          // Account state may have changed over HTTP since the socket connected (real-name, coins…).
          const fresh = await this.s.accounts.get(player.id);
          if (!fresh) return fail('unauthorized', 'Account no longer exists');
          Object.assign(player, fresh);
          const check = await checkStart(this.s, player, msg.options);
          if (!check.ok) return send({ type: 'startRejected', reason: check.reason, detail: check.detail });
          if (room && !room.multiplayer) room.close();
          await this.createRoom(player, check.plan, socket);
        } finally {
          this.startingSolo.delete(player.id);
        }
        return;
      }
      case 'createFriendRoom': {
        if (this.startingSolo.has(player.id) || (room && !room.gameOver && !room.isClosed)) return send({ type: 'friendRoomRejected', reason: 'inGame' });
        const hands = Number.isInteger(msg.handsPerGame) ? Math.min(Math.max(msg.handsPerGame, 1), this.deps.config.maxHandsPerGame) : this.deps.config.defaultHandsPerGame;
        const aiLevel = AI_LEVELS.includes(msg.aiLevel as AiLevel) ? (msg.aiLevel as AiLevel) : null;
        this.friends.create({ playerId: player.id, name: player.nickname, avatar: player.avatar }, hands, msg.xueliu === true, aiLevel);
        return;
      }
      case 'joinFriendRoom': {
        if (this.startingSolo.has(player.id) || (room && !room.gameOver && !room.isClosed)) return send({ type: 'friendRoomRejected', reason: 'inGame' });
        if (typeof msg.code !== 'string') return fail('badMessage', 'Malformed room number');
        const joined = this.friends.join({ playerId: player.id, name: player.nickname, avatar: player.avatar }, msg.code);
        if (typeof joined === 'string') send({ type: 'friendRoomRejected', reason: joined });
        return;
      }
      case 'leaveFriendRoom':
        if (!this.friends.tableOf(player.id)) return send({ type: 'friendRoom', room: null });
        this.friends.leave(player.id);
        return;
      case 'startFriendRoom': {
        const table = this.friends.tableOf(player.id);
        if (!table) return send({ type: 'friendRoomRejected', reason: 'notFound' });
        if (table.hostId !== player.id) return send({ type: 'friendRoomRejected', reason: 'notHost' });
        if (table.members.length < 2) return send({ type: 'friendRoomRejected', reason: 'needFriend' });
        const ids = msg.memberIds;
        if (ids !== undefined && (!Array.isArray(ids) || ids.length !== table.members.length || table.members.some((m, i) => m.playerId !== ids[i]))) {
          return send({ type: 'friendRoomRejected', reason: 'roomChanged' });
        }
        await this.startFriendGame(table, socket, msg.fillWithAi !== false);
        return;
      }
      case 'action': {
        if (!room) return fail('notInGame', 'No active game');
        if (!isWellFormedAction(msg.action) || !Number.isInteger(msg.version)) return fail('badMessage', 'Malformed action');
        const seat = this.seatIn(room, player.id);
        if ((msg.gameId !== undefined && msg.gameId !== room.id) ||
            (msg.handIndex !== undefined && msg.handIndex !== room.currentHandIndex)) {
          return send({ type: 'table', table: room.snapshot(seat), events: [] });
        }
        const error = room.humanAction({ ...msg.action, seat } as Action, msg.version, seat);
        if (error) fail('illegalAction', error);
        return;
      }
      case 'setAutoPlay':
        room?.setAutoPlay(!!msg.on, this.seatIn(room, player.id));
        return;
      case 'setFastPace':
        room?.setFastPace(!!msg.on);
        return;
      case 'skipToResults':
        room?.skipToResults();
        return;
      case 'nextHand':
        room?.nextHand(this.seatIn(room, player.id));
        return;
      case 'leaveGame':
        if (room?.gameOver && room.multiplayer) {
          this.rooms.delete(player.id);
          this.clearLimit(player.id);
        }
        room?.leave(this.seatIn(room, player.id));
        send({ type: 'left', reason: 'user' });
        return;
      case 'setBanter': {
        if (!BANTER_LEVELS.includes(msg.level)) return fail('badMessage', 'Unknown banter level');
        await this.s.accounts.updateProfile(player.id, { banterLevel: msg.level });
        player.banter_level = msg.level; // the room reads this object live
        send({ type: 'banter', level: msg.level });
        return;
      }
      case 'chat': {
        if (!room) return send({ type: 'chatRejected', reason: 'notInGame' });
        if (typeof msg.text !== 'string') return fail('badMessage', 'Malformed chat');
        const text = msg.text.trim();
        if (textLength(text) > this.deps.dialogue.chat.maxLength) return send({ type: 'chatRejected', reason: 'tooLong' });
        const seat = this.seatIn(room, player.id);
        const recipient = msg.target;
        const target = typeof recipient === 'number' && recipient !== seat &&
          (room.playerAt(recipient) !== null || room.aiSeats.some((ai) => ai.seat === recipient)) ? recipient : 'table';
        const admitted = this.chatGuard.admit(player.id);
        if (admitted) return send({ type: 'chatRejected', reason: admitted });
        // Moderate before any AI or display sees it (PRD §7.1).
        const verdict = await this.deps.moderator.check(text, 'playerChat');
        if (!verdict.allowed) {
          if (verdict.reason === 'unavailable') return send({ type: 'chatRejected', reason: 'blocked' });
          const suspendedUntil = this.chatGuard.violation(player.id);
          if (suspendedUntil !== null) await this.s.db.query('UPDATE players SET chat_suspended_until = $2 WHERE id = $1', [player.id, new Date(suspendedUntil)]);
          await this.s.db.query("INSERT INTO moderation_events (kind, player_id, text, reason, game_id) VALUES ('blockedPlayerMessage', $1, $2, $3, $4)", [
            player.id,
            text,
            verdict.reason ?? null,
            room.id,
          ]);
          return send({ type: 'chatRejected', reason: this.chatGuard.isSuspended(player.id) ? 'suspended' : 'blocked' });
        }
        room.playerChat(text, target, seat);
        return;
      }
      case 'quickPhrase': {
        const phrase = this.deps.dialogue.quickPhrases.find((q) => q.id === msg.id);
        if (!room || !phrase) return;
        const admitted = this.chatGuard.admit(player.id);
        if (admitted) return send({ type: 'chatRejected', reason: admitted });
        room.quickPhrase((this.languageOf(player.id) === 'en' && phrase.textEn) || phrase.text, this.seatIn(room, player.id));
        return;
      }
      case 'sticker': {
        if (!room || !(msg.id in STICKERS)) return;
        const admitted = this.chatGuard.admit(player.id);
        if (admitted) return send({ type: 'chatRejected', reason: admitted });
        room.sticker(msg.id, this.seatIn(room, player.id));
        return;
      }
      case 'reportLine': {
        const entry = room?.chatEntry(Number(msg.entryId));
        if (!room || !entry || !entry.text) return;
        if (entry.kind !== 'ai') {
          // Another real player's line (friend rooms): queued for review against the speaker.
          const speaker = room.playerAt(entry.seat);
          if (!speaker || speaker === player.id) return;
          await this.s.db.query("INSERT INTO moderation_events (kind, player_id, text, reason, game_id) VALUES ('reportedPlayerLine', $1, $2, $3, $4)", [
            speaker,
            entry.text,
            `reportedBy:${player.id}`,
            room.id,
          ]);
          send({ type: 'lineReported', entryId: entry.id });
          return;
        }
        const characterId = room.aiSeats.find((a) => a.seat === entry.seat)?.characterId ?? null;
        await this.s.db.query("INSERT INTO moderation_events (kind, player_id, character_id, text, game_id) VALUES ('reportedAiLine', $1, $2, $3, $4)", [
          player.id,
          characterId,
          entry.text,
          room.id,
        ]);
        send({ type: 'lineReported', entryId: entry.id });
        return;
      }
      case 'blockPlayer': {
        const blocked = room?.playerAt(msg.seat as Seat);
        if (!room || !blocked || blocked === player.id) return;
        await this.s.db.query('INSERT INTO player_blocks (player_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [player.id, blocked]);
        room.setBlocked(player.id, [blocked]);
        send({ type: 'playerBlocked', seat: msg.seat });
        return;
      }
      default:
        fail('badMessage', 'Unknown message type');
    }
  }

  /** Takes a player out of any game and disconnects them (suspension). */
  /** The admin lifted this player's chat suspension (Appendix D.5). */
  liftChatSuspension(playerId: string): void {
    this.chatGuard.lift(playerId);
  }

  kick(playerId: string): void {
    const room = this.rooms.get(playerId);
    // In a friend room the others play on; the kicked seat is auto-played.
    if (room?.multiplayer) room.leave(this.seatIn(room, playerId));
    else room?.close();
    this.friends.leave(playerId);
    for (const socket of this.sockets.get(playerId) ?? []) {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'error', code: 'unauthorized', message: 'Session ended' } satisfies ServerMessage));
      socket.close();
    }
    this.releaseConnections(playerId);
  }

  private releaseConnections(playerId: string): void {
    this.sockets.delete(playerId);
    this.languages.delete(playerId);
  }

  private async createRoom(player: PlayerRow, plan: GamePlan, socket: WebSocket): Promise<void> {
    // Persistent characters; skill is chosen independently per game (PRD §3.2), weighted by the table.
    const chosen = selectCharacters(this.deps.dialogue.roster, 3, this.rng);
    const memories = await this.loadMemories(player.id, chosen.map((c) => c.character.id));
    const ai: AiSeatSpec[] = chosen.map((c) => ({
      ...c,
      skill: pickWeighted(plan.aiSkill ?? this.deps.config.skillWeights, this.rng),
      memory: memories.get(c.character.id) ?? null,
    }));
    if (socket.readyState !== socket.OPEN || this.stopping) return;
    this.buildRoom(player, plan, ai, this.languageOf(player.id)).start(socket);
  }

  /** What each character remembers about this player (PRD §8). Memory is a bonus: never block a game on it. */
  private loadMemories(playerId: string, characterIds: string[]) {
    return this.s.memory.load(playerId, characterIds).catch((error) => {
      console.error('Loading AI memory failed:', error);
      return new Map();
    });
  }

  private buildRoom(
    player: PlayerRow,
    plan: GamePlan,
    ai: AiSeatSpec[],
    language: Language,
    restore?: { checkpoint: RoomCheckpoint; coinChange: number },
    guests: { seat: Seat; player: PlayerRow; plan: GamePlan }[] = [],
  ): Room {
    const room: Room = new Room({
      gameId: restore?.checkpoint.gameId ?? `g_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      config: this.deps.config,
      ruleSet: plan.ruleSet,
      baseScore: plan.baseScore,
      seed: this.nextSeed(),
      handSeed: () => (this.deps.handSeed ? this.deps.handSeed() : newHandSeed()),
      humanSeat: restore?.checkpoint.humanSeat ?? (0 as Seat),
      restore: restore?.checkpoint,
      pacer: this.pacer,
      coinChange: restore?.coinChange,
      human: { playerId: player.id, name: player.nickname, avatar: player.avatar },
      guests: guests.map((g) => ({ seat: g.seat, playerId: g.player.id, name: g.player.nickname, avatar: g.player.avatar })),
      ai,
      store: this.deps.hands,
      rng: createRng(this.nextSeed()),
      stake: plan.stake.kind === 'private' && plan.stake.baseScore === 0
        ? { ...plan.stake, aiLevel: AI_LEVELS.find((level) => plan.aiSkill?.[level] === 1) ?? null }
        : plan.stake,
      talk: {
        settings: this.deps.dialogue.settings,
        idleEveryDiscards: this.deps.dialogue.idleEveryDiscards,
        llm: this.deps.llm,
        llmTimeoutMs: this.deps.dialogue.llm.timeoutMs,
        moderator: this.deps.moderator,
        banterLevel: () => this.banterOf(player),
        language,
        onMemoryUsed: (ids) => void this.s.memory.markReferenced(ids).catch((e) => console.error('Memory update failed:', e)),
        onLine: (entry, speaker, aiSource) => {
          void this.s.db
            .query('INSERT INTO chat_log (player_id, game_id, seat, kind, speaker, text, sticker, ai_source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [
              // A friend's own lines are logged under their account; AI lines under the host's table.
              room.players.find((p) => p.seat === entry.seat)?.playerId ?? player.id,
              room.id,
              entry.seat,
              entry.kind,
              speaker,
              entry.text,
              entry.sticker,
              aiSource,
            ])
            .catch((error) => console.error('Writing chat log failed:', error));
        },
        onPlayerQuote: (text, target) => {
          // Friend rooms neither load nor contribute to solo character memories.
          if (room.multiplayer) return;
          const characterId = target === 'table' ? null : (room.aiSeats.find((a) => a.seat === target)?.characterId ?? null);
          void this.s.memory.recordQuote(player.id, characterId, text, room.id).catch((e) => console.error('Memory update failed:', e));
        },
      },
      onHandEnd: (r, handIndex, result) => this.queueHand(player, r, plan, handIndex, result),
      // A friend room is checkpointed under the host, with each friend's seat and plan.
      onChange: (r) => this.scheduleCheckpoint(player.id, r, plan, language, guests.map((g) => ({ seat: g.seat, plan: g.plan }))),
      onClosed: (r) => {
        for (const id of [player.id, ...guests.map((g) => g.player.id)]) {
          if (this.rooms.get(id) !== r) continue;
          this.rooms.delete(id);
          this.clearLimit(id);
        }
        if (!this.stopping) this.dropCheckpoint(player.id, r.id);
      },
    });
    this.rooms.set(player.id, room);
    this.scheduleLimit(player.id, room, plan);
    for (const g of guests) {
      this.rooms.set(g.player.id, room);
      this.scheduleLimit(g.player.id, room, g.plan, g.seat);
    }
    // Real players who block each other only ever share a friend room.
    if (guests.length) void this.loadBlocks(room, [player.id, ...guests.map((g) => g.player.id)]);
    return room;
  }

  private async loadBlocks(room: Room, playerIds: string[]): Promise<void> {
    try {
      const rows = await this.s.db.query<{ player_id: string; blocked_id: string }>('SELECT player_id, blocked_id FROM player_blocks WHERE player_id = ANY($1)', [playerIds]);
      for (const id of playerIds) room.setBlocked(id, rows.filter((r) => r.player_id === id).map((r) => r.blocked_id));
    } catch (error) {
      console.error('Loading blocks failed:', error);
    }
  }

  // ---------------------------------------------------------------------------
  // Restart safety: in-progress games are checkpointed and restored on start.
  // ---------------------------------------------------------------------------

  private scheduleCheckpoint(playerId: string, room: Room, plan: GamePlan, language: Language, guestPlans: SavedGame['guestPlans'] = []): void {
    // A finished friends' table can still be open on another player's screen.
    if (this.rooms.get(playerId) !== room) return;
    const pending = this.saveTimers.get(playerId);
    if (pending?.gameId === room.id) return;
    if (pending) clearTimeout(pending.timer);
    const write = async () => {
      if (this.saveTimers.get(playerId)?.gameId === room.id) this.saveTimers.delete(playerId);
      if (room.isClosed && !this.stopping) return;
      // A finished game (settled within the debounce window) has nothing to resume.
      if (room.gameOver) return void (await this.s.db.query('DELETE FROM active_games WHERE player_id = $1 AND game_id = $2', [playerId, room.id]).catch(() => undefined));
      const saved: SavedGame = { tracksProgress: true, room: room.checkpoint(), plan, language, guestPlans };
      await this.s.db
        .query(
          `INSERT INTO active_games (player_id, game_id, state, updated_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (player_id) DO UPDATE SET game_id = $2, state = $3, updated_at = now()`,
          [playerId, room.id, JSON.stringify(saved)],
        )
        .catch((error) => console.error('Saving game checkpoint failed:', error));
    };
    const run = () => {
      const previous = this.writing.get(playerId) ?? Promise.resolve();
      const next = previous.then(write);
      this.writing.set(playerId, next);
      void next.finally(() => {
        if (this.writing.get(playerId) === next) this.writing.delete(playerId);
      });
      return next;
    };
    this.saveTimers.set(playerId, { gameId: room.id, timer: setTimeout(() => void run(), CHECKPOINT_DEBOUNCE_MS), write: run });
  }

  private dropCheckpoint(playerId: string, gameId: string): void {
    const pending = this.saveTimers.get(playerId);
    if (pending?.gameId === gameId) {
      clearTimeout(pending.timer);
      this.saveTimers.delete(playerId);
    }
    void this.s.db.query('DELETE FROM active_games WHERE player_id = $1 AND game_id = $2', [playerId, gameId]).catch(() => undefined);
  }

  /** Rebuilds the games that were in progress when the server stopped. Returns how many were restored. */
  async restoreGames(): Promise<number> {
    const rows = await this.s.db.query<{ player_id: string; game_id: string; state: SavedGame }>('SELECT player_id, game_id, state FROM active_games');
    let restored = 0;
    for (const row of rows) {
      try {
        if (await this.restoreGame(row.player_id, row.state)) restored++;
        else this.dropCheckpoint(row.player_id, row.game_id);
      } catch (error) {
        console.error(`Restoring game ${row.game_id} failed:`, error);
        this.dropCheckpoint(row.player_id, row.game_id);
      }
    }
    return restored;
  }

  private async restoreGame(playerId: string, saved: SavedGame): Promise<boolean> {
    const player = await this.s.accounts.get(playerId);
    if (!player) return false;
    const { roster } = this.deps.dialogue;
    const ai: AiSeatSpec[] = [];
    for (const a of saved.room.ai) {
      const character = roster.characters.find((c) => c.id === a.characterId);
      const personality = character && roster.personalities.find((p) => p.id === character.personalityId);
      if (!character || !personality) return false; // deleted by an admin since
      ai.push({ character, personality: withOverrides(personality, character), skill: a.skill });
    }
    // Friend rooms bring their friends back to their seats (no AI memory there).
    const guests: { seat: Seat; player: PlayerRow; plan: GamePlan }[] = [];
    for (const g of saved.room.guests ?? []) {
      const guest = await this.s.accounts.get(g.playerId);
      const plan = saved.guestPlans?.find((p) => p.seat === g.seat)?.plan ?? saved.plan;
      if (!guest) return false; // account deleted since: the table can't be rebuilt as it was
      guests.push({ seat: g.seat, player: guest, plan });
    }
    if (!guests.length) {
      const memories = await this.loadMemories(playerId, ai.map((a) => a.character.id));
      for (const a of ai) a.memory = memories.get(a.character.id) ?? null;
    }
    const [{ total }] = await this.s.db.query<{ total: string }>(
      "SELECT COALESCE(sum(amount), 0) AS total FROM ledger WHERE player_id = $1 AND type = 'handSettlement' AND ref LIKE $2",
      [playerId, `${saved.room.gameId}:%`],
    );
    const room = this.buildRoom(player, saved.plan, ai, saved.language ?? 'zh', { checkpoint: saved.room, coinChange: Number(total) }, guests);
    // The server may have stopped before the last hand was settled; settlement is idempotent.
    if (room.handEnded) {
      await this.queueHand(player, room, saved.plan, room.currentHandIndex, room.lastResult!, !!saved.tracksProgress);
      if (room.gameOver) {
        room.close();
        return false;
      }
    }
    room.resume(this.deps.config.restoreGraceMs);
    return true;
  }

  /** Pays today's login reward if it is still due; null otherwise (already paid, or a concurrent connection paid it). */
  private async payLoginReward(playerId: string): Promise<{ amount: number; balance: number } | null> {
    try {
      const claim = await this.s.rewards.claim(playerId, this.s.now());
      return { amount: claim.amount, balance: claim.balance };
    } catch (error) {
      if (!(error instanceof AlreadyClaimedError)) console.error('Login reward failed:', error);
      return null;
    }
  }

  /** The character roster (live: admins can edit it). */
  get characters(): DialogueConfig['roster']['characters'] {
    return this.deps.dialogue.roster.characters;
  }

  /** Serialize payouts per player and freeze the hand boundary before any await. */
  private queueHand(player: PlayerRow, room: Room, plan: GamePlan, handIndex: number, result: HandResult, updateStats = true): Promise<void> {
    const final = room.gameOver;
    const history = room.historySaved;
    const players = room.players;
    const work = Promise.all(players.map((p) => this.payouts.get(p.playerId))).then(async () => {
      if (!room.multiplayer) await this.settle(player.id, room, plan, handIndex, result);
      const outcomes = await Promise.allSettled(players.map(async (p) => {
        if (final) {
          await this.finishGame(p.playerId, room.summary(p.seat), room, p.seat)
            .catch((error) => console.error('Saving game summary failed:', error));
        }
        if (final && !room.multiplayer) {
          const rank = await this.s.ranks.recordGame(player.id, room.id, plan.stake, room.totals, room.humanSeat).catch((error) => {
            console.error('Recording rank failed:', error);
            return null;
          });
          if (rank) {
            room.rankResult = rank;
            this.sendToPlayer(player.id, { type: 'rank', result: rank, rankVersion: rank.rankVersion });
          }
        }
        // Friend seats count toward lifetime totals without writing AI memories.
        try {
          if (updateStats && room.multiplayer) {
            const { stats } = extractHandMemory({ humanSeat: p.seat, characters: [], result, playerName: p.name });
            await this.s.memory.recordHand(p.playerId, room.id, [], [], stats, handIndex);
            if (final) await this.s.memory.finishGame(p.playerId, [], room.id);
          } else if (updateStats) {
            await this.remember(player, room, plan, result, handIndex, final);
          }
        } catch (error) {
          console.error('Recording player progress failed:', error);
        }
        const rewards = await this.s.achievements.recordHand(p.playerId, p.seat, result).catch((error) => {
          console.error('Recording achievements failed:', error);
          return [];
        });
        if (rewards.length) this.sendToPlayer(p.playerId, { type: 'rewards', items: rewards, ...await this.s.wallet.snapshot(p.playerId) });
        await history;
        const stats = await this.s.memory.stats(p.playerId);
        if (stats) this.sendToPlayer(p.playerId, { type: 'progress', handsPlayed: stats.handsPlayed, gamesPlayed: stats.gamesPlayed });
      }));
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') console.error('Recording seat result failed:', outcome.reason);
      }
    }).catch((error) => console.error('Hand settlement failed:', error)).finally(() => {
      for (const p of players) if (this.payouts.get(p.playerId) === work) this.payouts.delete(p.playerId);
    });
    for (const p of players) this.payouts.set(p.playerId, work);
    this.track(work);
    return work;
  }

  /** Starts a friend room: members take seats in join order, AI fill the rest. */
  private async startFriendGame(table: FriendTable, hostSocket: WebSocket, fillWithAi = true): Promise<void> {
    const players: { player: PlayerRow; plan: GamePlan }[] = [];
    // A member can leave, join or start elsewhere while account checks are pending.
    const members = table.members.slice();
    const hostId = table.hostId;
    const stillWaiting = () => {
      if (this.stopping || hostSocket.readyState !== hostSocket.OPEN || this.friends.tableOf(hostId) !== table) return false;
      if (table.hostId === hostId && table.members.length === members.length && members.every((m, i) => table.members[i] === m)) return true;
      this.sendToPlayer(hostId, { type: 'friendRoomRejected', reason: 'roomChanged' });
      return false;
    };
    for (const m of members) {
      const p = await this.s.accounts.get(m.playerId);
      if (!stillWaiting()) return;
      if (!p) return this.sendToPlayer(hostId, { type: 'friendRoomRejected', reason: 'blocked', detail: m.name });
      // Play limits (minors, guest trial, real name) apply to every member, not just the host.
      const check = await checkStart(this.s, p, { private: { baseScore: 0, handsPerGame: table.handsPerGame, rules: { xueliu: table.xueliu } } });
      if (!stillWaiting()) return;
      if (!check.ok) {
        this.sendToPlayer(table.hostId, { type: 'friendRoomRejected', reason: 'blocked', detail: p.nickname });
        this.sendToPlayer(p.id, { type: 'startRejected', reason: check.reason, detail: check.detail });
        return;
      }
      players.push({ player: p, plan: { ...check.plan, stake: { kind: 'friend', name: '好友房', baseScore: 0, multiplier: 0, inviteCode: table.code } } });
    }
    if (players.length < 2) return void this.sendToPlayer(table.hostId, { type: 'friendRoomRejected', reason: 'needFriend' });
    for (const { player } of players) {
      const old = this.rooms.get(player.id);
      if (old && !old.multiplayer) old.close();
    }
    // Fewer than four without AI: 三人两房 / 二人两房 (two players sit opposite each other).
    const small = !fillWithAi && players.length < 4 ? smallTableRules(players.length as 2 | 3) : null;
    if (small) for (const p of players) p.plan = { ...p.plan, ruleSet: { ...p.plan.ruleSet, ...small } };
    const seats = small?.seats ?? ([0, 1, 2, 3] as Seat[]);
    const [host, ...rest] = players;
    const guests = rest.map((g, i) => ({ seat: seats[i + 1], player: g.player, plan: g.plan }));
    const chosen = selectCharacters(this.deps.dialogue.roster, seats.length - players.length, this.rng);
    const ai: AiSeatSpec[] = chosen.map((c) => ({ ...c, skill: table.aiLevel ?? pickWeighted(this.deps.config.skillWeights, this.rng), memory: null }));
    this.friends.close(table);
    const room = this.buildRoom(host.player, host.plan, ai, this.languageOf(host.player.id), undefined, guests);
    const openSocket = (id: string) => [...(this.sockets.get(id) ?? [])].reverse().find((s) => s.readyState === s.OPEN);
    room.start(hostSocket, new Map(guests.flatMap((g) => (openSocket(g.player.id) ? [[g.seat, openSocket(g.player.id)!] as const] : []))));
  }

  /** Long-term memory write path (PRD Appendix B.2). */
  private async remember(player: PlayerRow, room: Room, plan: GamePlan, result: HandResult, handIndex: number, final: boolean): Promise<void> {
    const memory = extractHandMemory({ humanSeat: room.humanSeat, characters: room.aiSeats, result, playerName: player.nickname });
    await this.s.memory.recordHand(player.id, room.id, memory.relationships, memory.events, memory.stats, handIndex);
    if (!final) return;
    const totals = room.totals;
    await this.s.memory.finishGame(
      player.id,
      room.aiSeats.map((a) => ({ characterId: a.characterId, delta: gameEndRivalry(totals[room.humanSeat], totals[a.seat], plan.baseScore) })),
      room.id,
    );
    // One LLM call per game polishes the summaries; templates are kept if it fails.
    this.track(summarizeGame(this.s.memory, this.deps.llm, this.deps.moderator, {
      playerId: player.id,
      gameId: room.id,
      playerName: player.nickname,
      characterNames: new Map(room.aiSeats.map((a) => [a.characterId, a.name])),
    }).then(() => undefined));
  }

  /**
   * Coin settlement after each hand (PRD §21): points × multiplier, a loss
   * capped at the player's balance, idempotent per (game, hand). AI seats
   * are backed by the house, so only the human's wallet changes.
   */
  private async settle(playerId: string, room: Room, plan: GamePlan, handIndex: number, result: HandResult): Promise<void> {
    const points = result.deltas[room.humanSeat];
    if (plan.multiplier > 0 && points !== 0) {
      const change = await this.s.wallet.apply(playerId, points * plan.multiplier, 'handSettlement', `${room.id}:${handIndex}`, {
        gameId: room.id,
        handIndex,
        points,
        stake: plan.stake,
      });
      const gameTotal = room.recordSettlement(handIndex, change.applied, change.duplicate);
      this.sendToPlayer(playerId, { type: 'wallet', balance: change.balance, ledgerId: change.ledgerId, change: { gameId: room.id, amount: change.applied, requested: change.requested, handIndex, gameTotal } });
    }
  }

  /** Shows the result now, or stores it for the next login if the player is away (PRD §14.1). */
  private async finishGame(playerId: string, summary: GameSummary, room: Room, seat: Seat = room.humanSeat): Promise<void> {
    if (room.players.find((p) => p.seat === seat)?.connected) {
      room.sendTo(seat, { type: 'gameSummary', summary });
      return;
    }
    await this.s.db.query(
      'INSERT INTO pending_results (player_id, payload) VALUES ($1, $2) ON CONFLICT (player_id) DO UPDATE SET payload = $2, created_at = now()',
      [playerId, JSON.stringify(summary)],
    );
  }

  private async deliverPendingResult(playerId: string, send: (m: ServerMessage) => void): Promise<void> {
    const rows = await this.s.db.query<{ payload: GameSummary }>('DELETE FROM pending_results WHERE player_id = $1 RETURNING payload', [playerId]);
    if (rows.length) send({ type: 'pendingResult', summary: rows[0].payload });
  }

  /** Minor play windows and the guest trial end games on time (Appendix D.2–D.3). */
  private scheduleLimit(playerId: string, room: Room, plan: GamePlan, seat: Seat = room.humanSeat): void {
    this.clearLimit(playerId);
    const endsAt = plan.limitEndsAt;
    if (endsAt === null) return;
    const now = this.s.now().getTime();
    const kind = plan.limitKind === 'guestTrial' ? 'guestTrialOver' : 'minorTimeLimit';
    const timers: NodeJS.Timeout[] = [];
    const warnAt = endsAt - LIMIT_WARNING_MS;
    if (warnAt > now) {
      timers.push(setTimeout(() => room.sendTo(seat, { type: 'notice', kind, endsAt }), warnAt - now));
    }
    timers.push(
      setTimeout(() => {
        if (room.isClosed || room.gameOver) return;
        room.sendTo(seat, { type: 'notice', kind, endsAt });
        room.sendTo(seat, { type: 'left', reason: kind });
        // Leaving never voids settlement: auto-play finishes the game (PRD §14.1).
        room.leave(seat);
      }, Math.max(0, endsAt - now)),
    );
    this.limitTimers.set(playerId, timers);
  }

  private clearLimit(playerId: string): void {
    for (const t of this.limitTimers.get(playerId) ?? []) clearTimeout(t);
    this.limitTimers.delete(playerId);
  }

  /** Ends the player's game, e.g. when the account is deleted. */
  closePlayer(playerId: string): void {
    this.rooms.get(playerId)?.close();
  }

  private track(work: Promise<void>): void {
    const p = work.catch((error) => console.error('Settlement failed:', error)).finally(() => this.settling.delete(p));
    this.settling.add(p);
  }

  private nextSeed(): number {
    return this.deps.seed ? this.deps.seed() : randomInt(0, 2 ** 32 - 1);
  }

  /** Stops every room; their latest state is checkpointed so the next start can resume them. */
  async closeAll(): Promise<void> {
    this.stopping = true;
    const writes = [...this.saveTimers.values()].map(({ timer, write }) => {
      clearTimeout(timer);
      return write();
    });
    for (const room of this.rooms.values()) room.close();
    for (const id of [...this.limitTimers.keys()]) this.clearLimit(id);
    this.pacer.dispose();
    await Promise.all([...writes, ...this.writing.values(), ...this.payouts.values()]);
  }
}

/** 128 bits from the CSPRNG for each hand: far too many walls to search from a player's own tiles. */
export function newHandSeed(): string {
  return randomBytes(16).toString('hex');
}

/** Normalizes arbitrary non-negative weights into a random pick (PRD §4.2, §37). */
export function pickWeighted<K extends string>(weights: Record<K, number>, rng: Rng): K {
  const entries = (Object.entries(weights) as [K, number][]).filter(([, w]) => w > 0);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  if (total <= 0) throw new Error('All weights are zero');
  let r = rng() * total;
  for (const [k, w] of entries) {
    if ((r -= w) < 0) return k;
  }
  return entries[entries.length - 1][0];
}

const ACTION_TYPES = new Set(['swap', 'dingque', 'discard', 'selfKong', 'zimo', 'hu', 'pong', 'kong', 'pass']);

function isWellFormedAction(a: unknown): a is Omit<Action, 'seat'> {
  if (!a || typeof a !== 'object') return false;
  const action = a as Record<string, unknown>;
  if (!ACTION_TYPES.has(action.type as string)) return false;
  if (action.type === 'swap') return Array.isArray(action.tiles) && action.tiles.every(isValidTile);
  if (action.type === 'discard' || action.type === 'selfKong') return isValidTile(action.tile);
  if (action.type === 'dingque') return [0, 1, 2].includes(action.suit as number);
  return true;
}
