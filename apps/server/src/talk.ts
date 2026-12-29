/**
 * Table conversation for one room (PRD §6–§7, §18, §46). Turns game events
 * and player messages into AI lines: templates and stickers immediately,
 * LLM lines asynchronously. Nothing here ever blocks or alters gameplay.
 */
import { assessHand } from '@mahjong/ai-play';
import {
  buildDialogueRequest,
  reunionWeight,
  chooseIntent,
  detectTriggers,
  newDirectorState,
  normalizeReply,
  noteSpoken,
  planSpeech,
  templateLine,
  textLength,
  type BanterLevel,
  type ChatLine,
  type DialogueRequest,
  type DialogueSettings,
  type Language,
  type Moderator,
  type Rng,
  type Speaker,
  type SpeechPlan,
  type StickerId,
  type Trigger,
} from '@mahjong/dialogue';
import type { GameEvent, HandView, Seat } from '@mahjong/engine';
import type { ChatEntry } from '@mahjong/protocol';
import type { LlmProvider } from './llm/provider';

export type AiLineSource = 'template' | 'llm' | 'sticker';

export interface TalkDeps {
  speakers: Speaker[];
  humanSeat: Seat;
  settings: DialogueSettings;
  idleEveryDiscards: number;
  llm: LlmProvider;
  llmTimeoutMs?: number;
  moderator: Moderator;
  rng: Rng;
  level(): BanterLevel;
  nameOf(seat: Seat): string;
  /** Language the table talks in. */
  language?: Language;
  viewFor(seat: Seat): HandView;
  /** Current engine action count and hand index (relevance window). */
  version(): number;
  handIndex(): number;
  /** `aiSource` says how an AI line was made; it is stored, never sent to clients (Appendix D.4). */
  emit(entry: ChatEntry, aiSource: AiLineSource | null): void;
  now?(): number;
  /** Memory events that went into an LLM prompt (so they are not repeated too often). */
  onMemoryUsed?(eventIds: number[]): void;
  /** A moderated player line, offered to long-term memory. */
  onPlayerQuote?(text: string, target: Seat | 'table'): void;
}

// Older checkpoints contain plain ChatEntry objects with no hand attribution.
export type SavedChatEntry = ChatEntry & { handIndex?: number };

const CHAT_LOG_SIZE = 30;

const weight = (s: Speaker) => (s.memory ? reunionWeight(s.memory) : 0);
/** Minimum spacing between two displayed AI lines. */
const LINE_GAP_MS = 1200;
// Allow the default six-second model timeout plus a short wait for the floor.
const MAX_LINE_AGE_MS = 8000;
type Turn = Trigger & { startedAt: number; chatId: number };

export class TableTalk {
  private state = newDirectorState();
  private log: SavedChatEntry[] = [];
  private nextId = 1;
  private discardsSinceLine = 0;
  private nextFreeAt = 0;
  private settledVersion: number | null = null;
  private timers = new Set<NodeJS.Timeout>();
  private disposed = false;
  private generations = new Map<AbortController, { trigger: Turn; seat: Seat }>();
  /** LLM requests still in flight (tests can await them). */
  readonly pending = new Set<Promise<void>>();

  constructor(private readonly deps: TalkDeps) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  get chatLog(): ChatEntry[] {
    return this.log.map(({ handIndex: _hand, ...entry }) => entry);
  }

  get savedChat(): SavedChatEntry[] {
    return [...this.log];
  }

  /** Continues a table conversation saved before a server restart. */
  restoreLog(entries: SavedChatEntry[]): void {
    this.log = entries.slice(-CHAT_LOG_SIZE);
    this.nextId = Math.max(0, ...entries.map((e) => e.id)) + 1;
  }

  onHandStart(): void {
    // A queued reaction to the previous settlement should not start a new conversation.
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.cancelObsolete();
    this.settledVersion = null;
    this.state.llmRequestsThisHand = 0;
    this.discardsSinceLine = 0;
    // First hand of a game: the character with the most history greets the player (PRD §8).
    if (this.deps.handIndex() === 0) {
      const best = [...this.deps.speakers].sort((a, b) => weight(b) - weight(a))[0];
      if (best && weight(best) > 0) {
        this.handle({ ...this.trigger('reunion', 'high'), subject: best.seat, object: this.deps.humanSeat });
        return;
      }
    }
    this.handle(this.trigger('handStart', 'low'));
  }

  /** Events must contain only public information. */
  onEvents(events: GameEvent[]): void {
    const view = this.deps.viewFor(this.deps.humanSeat);
    if (view.phase === 'ended') this.settledVersion = this.deps.version();
    this.cancelObsolete();
    const triggers = detectTriggers(events, {
      handIndex: this.deps.handIndex(),
      version: this.deps.version(),
      humanSeat: this.deps.humanSeat,
      view,
    });
    for (const t of triggers) this.handle(t);

    this.discardsSinceLine += events.filter((e) => e.type === 'discard').length;
    if (view.phase === 'play' && this.discardsSinceLine >= this.deps.idleEveryDiscards) {
      this.discardsSinceLine = 0;
      this.handle(this.trigger('idle', 'low'));
    }
  }

  /** A moderated player message (PRD §7.1). */
  /** A real player's line; `seat` is the speaker (the host unless a friend at the same table spoke). */
  onPlayerChat(text: string, target: Seat | 'table', seat: Seat = this.deps.humanSeat): void {
    this.record({ seat, kind: 'player', text, sticker: null, target });
    if (seat === this.deps.humanSeat) this.deps.onPlayerQuote?.(text, target);
    this.handle({ ...this.trigger('playerChat', 'high'), subject: seat, object: target === 'table' ? undefined : target, text });
  }

  onQuickPhrase(text: string, seat: Seat = this.deps.humanSeat): void {
    this.record({ seat, kind: 'quickPhrase', text, sticker: null, target: 'table' });
    this.handle({ ...this.trigger('playerQuickPhrase', 'low'), subject: seat, text });
  }

  onSticker(sticker: StickerId, seat: Seat = this.deps.humanSeat): void {
    this.record({ seat, kind: 'sticker', text: null, sticker, target: 'table' });
    this.handle({ ...this.trigger('playerSticker', 'low'), subject: seat, text: sticker });
  }

  dispose(): void {
    this.disposed = true;
    this.cancelObsolete();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private trigger(kind: Trigger['kind'], importance: Trigger['importance']): Trigger {
    return { kind, importance, version: this.deps.version(), handIndex: this.deps.handIndex() };
  }

  private handle(trigger: Trigger | Turn): void {
    if (this.disposed) return;
    const turn: Turn = 'startedAt' in trigger
      ? trigger
      : { ...trigger, startedAt: this.now(), chatId: this.nextId - 1 };
    const plans = planSpeech(trigger, this.deps.speakers, {
      now: this.now(),
      level: this.deps.level(),
      settings: this.deps.settings,
      state: this.state,
      llmAvailable: this.deps.llm.name !== 'none',
      rng: this.deps.rng,
    });
    for (const plan of plans) this.speak(plan, turn);
  }

  private speak(plan: SpeechPlan, trigger: Turn): void {
    const speaker = this.deps.speakers.find((s) => s.seat === plan.seat)!;
    const view = this.deps.viewFor(plan.seat);
    const intent = chooseIntent(assessHand(view), speaker.personality, this.deps.settings, trigger, this.deps.rng);
    // Reserve the slot now so the same seat isn't picked again while a line is being prepared.
    noteSpoken(this.state, plan.seat, this.now());
    const level = this.deps.level();
    const target: Seat | 'table' = trigger.subject !== undefined && trigger.subject !== plan.seat ? trigger.subject : 'table';

    const template = () =>
      templateLine(
        {
          trigger,
          seat: plan.seat,
          intent,
          personality: speaker.personality,
          level,
          nameOf: this.deps.nameOf,
          lastAiText: this.log.filter((e) => e.kind === 'ai' && e.text).at(-1)?.text,
          catchphrases: this.deps.language === 'en' ? speaker.character.catchphrasesEn : speaker.character.catchphrases,
          memory: speaker.memory,
          humanSeat: this.deps.humanSeat,
          language: this.deps.language,
        },
        this.deps.rng,
      );
    const sticker = (): StickerId | null => {
      const own = speaker.personality.stickers;
      const chance = speaker.personality.stickerTendency * this.deps.settings.stickerFrequency * 0.4;
      return own.length && this.deps.rng() < chance ? own[Math.floor(this.deps.rng() * own.length)] : null;
    };

    if (plan.mode === 'sticker') {
      const s = speaker.personality.stickers[Math.floor(this.deps.rng() * speaker.personality.stickers.length)];
      if (s) this.schedule(trigger, plan.seat, null, s, target, 'sticker');
      return;
    }
    if (plan.mode === 'template') {
      this.schedule(trigger, plan.seat, template, sticker(), target, 'template');
      return;
    }

    this.state.llmRequestsThisHand++;
    const request = buildDialogueRequest({
      character: speaker.character,
      personality: speaker.personality,
      view,
      trigger,
      intent,
      level,
      settings: this.deps.settings,
      humanSeat: this.deps.humanSeat,
      nameOf: this.deps.nameOf,
      humanSeats: view.ruleSet.seats.filter((seat) => !this.deps.speakers.some((s) => s.seat === seat)),
      recentChat: this.recentChat(trigger),
      handIndex: this.deps.handIndex(),
      memory: speaker.memory,
      language: this.deps.language,
    });
    if (speaker.memory?.events.length) this.deps.onMemoryUsed?.(speaker.memory.events.map((e) => e.id));
    const job = this.generate(request, trigger, plan.seat)
      .then(async (reply) => {
        if (!this.stillRelevant(trigger, plan.seat)) return;
        const line = reply ? normalizeReply(reply, plan.seat) : null;
        // Long verbatim echoes derail follow-ups. Keep short answers such as "yes" valid.
        const echo = line?.text && textLength(line.text) > 6 && this.log.slice(-6).some(
          (entry) => entry.seat === plan.seat && entry.kind === 'ai' && entry.text === line.text,
        );
        if (line?.text && !echo) {
          const verdict = await this.deps.moderator.check(line.text, 'aiLine');
          if (verdict.allowed) {
            this.schedule(trigger, plan.seat, line.text, line.sticker, line.target, 'llm');
            return;
          }
        } else if (!echo && line?.sticker) {
          this.schedule(trigger, plan.seat, null, line.sticker, line.target, 'llm');
          return;
        }
        if (reply && line === null) return; // the model chose silence
        this.schedule(trigger, plan.seat, template, sticker(), target, 'template');
      })
      .catch((error) => console.warn('Dialogue line failed:', error))
      .finally(() => this.pending.delete(job));
    this.pending.add(job);
  }

  private cancelObsolete(): void {
    for (const [controller, { trigger, seat }] of this.generations) {
      if (!this.stillRelevant(trigger, seat)) controller.abort();
    }
  }

  // A provider can ignore cancellation. Stop waiting independently, and
  // check elapsed time in case a result beats an overdue timer callback.
  private async generate(request: DialogueRequest, trigger: Turn, seat: Seat) {
    const deadline = Math.min(
      trigger.startedAt + MAX_LINE_AGE_MS,
      this.now() + (this.deps.llmTimeoutMs ?? 6000),
    );
    const controller = new AbortController();
    const { signal } = controller;
    this.generations.set(controller, { trigger, seat });
    const cancelled = new Promise<null>((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true });
    });
    const timer = setTimeout(() => controller.abort(), deadline - this.now());
    try {
      const reply = await Promise.race([this.deps.llm.generate(request, signal), cancelled]);
      return this.now() < deadline ? reply : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      this.generations.delete(controller);
    }
  }

  /** Drop lines whose moment has passed (PRD §6.4). */
  private stillRelevant(trigger: Turn, speaker?: Seat): boolean {
    if (this.disposed || this.now() - trigger.startedAt >= MAX_LINE_AGE_MS) return false;
    if (trigger.kind === 'aiSpoke' && trigger.chatId !== this.nextId - 1) return false;
    // A named question takes precedence over this speaker's older game reactions.
    if (speaker !== undefined && trigger.kind !== 'playerChat' && this.log.some(
      (e) => e.id > trigger.chatId && e.kind === 'player' && e.target === speaker,
    )) return false;
    // Let player conversation interrupt background chatter, including queued lines.
    if (['handStart', 'dingque', 'idle', 'pong', 'kong', 'dangerousDiscard'].includes(trigger.kind) &&
        this.log.some((e) => e.id > trigger.chatId && e.kind !== 'ai')) return false;
    if (trigger.kind === 'playerChat') {
      // A newer question supersedes this one only in the same conversation.
      if (this.log.some((e) =>
        e.id > trigger.chatId && e.kind === 'player' && e.seat === trigger.subject && e.target === (trigger.object ?? 'table'),
      )) return false;
    }
    if (trigger.handIndex !== this.deps.handIndex()) return false;
    // The last action can both award a win and settle the hand. Keep both reactions.
    if (this.settledVersion !== null && trigger.version < this.settledVersion) return false;
    return this.deps.version() - trigger.version <= this.deps.settings.relevanceWindowActions;
  }

  private schedule(
    trigger: Turn,
    seat: Seat,
    content: string | null | (() => string | null),
    sticker: StickerId | null,
    target: Seat | 'table',
    source: AiLineSource,
  ): void {
    if (!this.stillRelevant(trigger, seat)) return;
    const enqueue = (delay: number) => {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        display();
      }, delay);
      this.timers.add(timer);
    };
    const display = () => {
      if (!this.stillRelevant(trigger, seat)) return;
      // Timers can wake together after a stall. Only a displayed line takes a slot.
      const now = this.now();
      if (now < this.nextFreeAt) return enqueue(this.nextFreeAt - now);
      // Concurrent fallbacks should see what was actually said in the preceding slot.
      const text = typeof content === 'function' ? content() : content;
      if (typeof content === 'function' && !text) return;
      this.nextFreeAt = now + LINE_GAP_MS;
      noteSpoken(this.state, seat, now);
      this.discardsSinceLine = 0;
      this.record({ seat, kind: 'ai', text, sticker, target }, source);
      // AI-to-AI chatter: occasionally another character answers (one level deep).
      if (text && trigger.kind !== 'aiSpoke' && this.deps.rng() < this.deps.settings.aiReplyChance) {
        // Planning immediately would always fail the cooldown set by noteSpoken above.
        const followUp: Turn = {
          ...this.trigger('aiSpoke', 'low'), subject: seat, object: target === 'table' ? undefined : target,
          text, startedAt: now, chatId: this.nextId - 1,
        };
        const replyTimer = setTimeout(() => {
          this.timers.delete(replyTimer);
          if (this.stillRelevant(followUp)) this.handle(followUp);
        }, this.deps.settings.tableCooldownMs);
        this.timers.add(replyTimer);
      }
    };
    // Time spent waiting for the model already counts as thinking time.
    const delay = source === 'llm' ? 0 : 400 + Math.floor(this.deps.rng() * 700);
    enqueue(Math.max(0, delay - (this.now() - trigger.startedAt)));
  }

  private record(entry: Omit<ChatEntry, 'id' | 'at'>, aiSource: AiLineSource | null = null): void {
    const full: ChatEntry = { ...entry, id: this.nextId++, at: this.now() };
    this.log.push({ ...full, handIndex: this.deps.handIndex() });
    if (this.log.length > CHAT_LOG_SIZE) this.log.shift();
    this.cancelObsolete();
    this.deps.emit(full, aiSource);
  }

  private recentChat(trigger: Trigger): ChatLine[] {
    // These events are recorded immediately before dispatch and quoted in the trigger.
    const quoted = trigger.kind === 'playerChat' || trigger.kind === 'playerQuickPhrase' || trigger.kind === 'aiSpoke';
    const history = quoted ? this.log.slice(0, -1) : this.log;
    return history
      .filter((e) => e.text)
      .slice(-6)
      .map((e) => ({ handIndex: e.handIndex, seat: e.seat, target: e.target, name: this.deps.nameOf(e.seat), text: e.text!, fromPlayer: e.kind !== 'ai' }));
  }
}
