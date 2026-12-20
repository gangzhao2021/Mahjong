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

export class TableTalk {
  private state = newDirectorState();
  private log: SavedChatEntry[] = [];
  private nextId = 1;
  private discardsSinceLine = 0;
  private nextFreeAt = 0;
  private settledVersion: number | null = null;
  private timers = new Set<NodeJS.Timeout>();
  private disposed = false;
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
    this.nextFreeAt = 0;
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
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private trigger(kind: Trigger['kind'], importance: Trigger['importance']): Trigger {
    return { kind, importance, version: this.deps.version(), handIndex: this.deps.handIndex() };
  }

  private handle(trigger: Trigger): void {
    if (this.disposed) return;
    const plans = planSpeech(trigger, this.deps.speakers, {
      now: this.now(),
      level: this.deps.level(),
      settings: this.deps.settings,
      state: this.state,
      llmAvailable: this.deps.llm.name !== 'none',
      rng: this.deps.rng,
    });
    for (const plan of plans) this.speak(plan, trigger);
  }

  private speak(plan: SpeechPlan, trigger: Trigger): void {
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
      const text = template();
      if (text) this.schedule(trigger, plan.seat, text, sticker(), target, 'template');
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
    const job = this.deps.llm
      .generate(request)
      .then(async (reply) => {
        if (this.disposed || !this.stillRelevant(trigger)) return;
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
        const text = template();
        if (text) this.schedule(trigger, plan.seat, text, sticker(), target, 'template');
      })
      .catch((error) => console.warn('Dialogue line failed:', error))
      .finally(() => this.pending.delete(job));
    this.pending.add(job);
  }

  /** Drop lines whose moment has passed (PRD §6.4). */
  private stillRelevant(trigger: Trigger): boolean {
    if (trigger.handIndex !== this.deps.handIndex()) return false;
    // The last action can both award a win and settle the hand. Keep both reactions.
    if (this.settledVersion !== null && trigger.version < this.settledVersion) return false;
    return this.deps.version() - trigger.version <= this.deps.settings.relevanceWindowActions;
  }

  private schedule(
    trigger: Trigger,
    seat: Seat,
    text: string | null,
    sticker: StickerId | null,
    target: Seat | 'table',
    source: AiLineSource,
  ): void {
    if (!this.stillRelevant(trigger)) return;
    const now = this.now();
    const natural = source === 'llm' ? 0 : 400 + Math.floor(this.deps.rng() * 700);
    const at = Math.max(now + natural, this.nextFreeAt);
    this.nextFreeAt = at + LINE_GAP_MS;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.disposed || !this.stillRelevant(trigger)) return;
      noteSpoken(this.state, seat, this.now());
      this.discardsSinceLine = 0;
      this.record({ seat, kind: 'ai', text, sticker, target }, source);
      // AI-to-AI chatter: occasionally another character answers (one level deep).
      if (text && trigger.kind !== 'aiSpoke' && this.deps.rng() < this.deps.settings.aiReplyChance) {
        // Planning immediately would always fail the cooldown set by noteSpoken above.
        const followUp: Trigger = { ...this.trigger('aiSpoke', 'low'), subject: seat, object: target === 'table' ? undefined : target, text };
        const nextId = this.nextId;
        const replyTimer = setTimeout(() => {
          this.timers.delete(replyTimer);
          if (this.nextId === nextId && this.stillRelevant(followUp)) this.handle(followUp);
        }, this.deps.settings.tableCooldownMs);
        this.timers.add(replyTimer);
      }
    }, at - now);
    this.timers.add(timer);
  }

  private record(entry: Omit<ChatEntry, 'id' | 'at'>, aiSource: AiLineSource | null = null): void {
    const full: ChatEntry = { ...entry, id: this.nextId++, at: this.now() };
    this.log.push({ ...full, handIndex: this.deps.handIndex() });
    if (this.log.length > CHAT_LOG_SIZE) this.log.shift();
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
