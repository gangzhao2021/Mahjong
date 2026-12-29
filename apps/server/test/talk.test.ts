import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_QUICK_PHRASES, LocalModerator, type DialogueReply, type DialogueRequest, type Speaker } from '@mahjong/dialogue';
import { createRng, DEFAULT_RULESET, createHand, viewFor, type Seat } from '@mahjong/engine';
import type { ChatEntry, ServerMessage } from '@mahjong/protocol';
import { describe, expect, it, vi } from 'vitest';
import { createLlmProvider, loadDialogueConfig } from '../src/dialogueConfig';
import { AnthropicLlm } from '../src/llm/anthropic';
import { OpenAiCompatibleLlm } from '../src/llm/openaiCompatible';
import { BudgetedLlm, NoLlm, type LlmProvider } from '../src/llm/provider';
import { Room } from '../src/room';
import { MemoryHandLogStore } from '../src/store';
import { TableTalk } from '../src/talk';
import { Client, FAST, isTable, startServer } from './helpers';

class FakeLlm implements LlmProvider {
  readonly name = 'fake';
  readonly requests: DialogueRequest[] = [];
  constructor(private readonly reply: (req: DialogueRequest) => DialogueReply | null = () => ({ text: '你好呀', target: '0', sticker: 'none' })) {}
  async generate(req: DialogueRequest): Promise<DialogueReply | null> {
    this.requests.push(req);
    return this.reply(req);
  }
}

type ChatMsg = Extract<ServerMessage, { type: 'chat' }>;
type Rejected = Extract<ServerMessage, { type: 'chatRejected' }>;
const isChat = (pred: (e: ChatEntry) => boolean) => (m: ServerMessage): m is ChatMsg => m.type === 'chat' && pred(m.entry);
const isRejected = (m: ServerMessage): m is Rejected => m.type === 'chatRejected';

/** AIs think slowly here so the table stays still while we chat. */
const CALM = { ...FAST, timers: { ...FAST.timers, swapMs: 60_000, dingqueMs: 60_000 }, ai: { minDelayMs: 60_000, maxDelayMs: 60_001, beginnerExtraMs: 0 } };

async function joinGame(llm: LlmProvider, device = 'device-chat-1', dialogue = loadDialogueConfig('global')) {
  const server = await startServer(CALM, { llm, dialogue });
  const client = await Client.connect(server);
  const welcome = await client.hello(device);
  client.send({ type: 'startGame', options: { private: { baseScore: 0, handsPerGame: 1 } } });
  const table = await client.next(isTable);
  return { server, client, welcome, table };
}

describe('AI characters', () => {
  it('keeps chat from consuming the random draws used by AI decisions and timing', () => {
    const { settings, roster } = loadDialogueConfig('global');
    const rng = vi.fn(createRng(42));
    const room = new Room({
      gameId: 'test', config: CALM, ruleSet: DEFAULT_RULESET, baseScore: 1, seed: 123, handSeed: () => 12,
      humanSeat: 0, human: { playerId: 'p1', name: 'Sam', avatar: '' }, rng,
      ai: roster.characters.slice(0, 3).map((character) => ({
        character, personality: roster.personalities.find((p) => p.id === character.personalityId)!, skill: 'beginner',
      })),
      store: new MemoryHandLogStore(), stake: { kind: 'private', name: 'test', baseScore: 1, multiplier: 0 },
      talk: { settings, idleEveryDiscards: 9, llm: new NoLlm(), moderator: new LocalModerator(), banterLevel: () => 'spicy' },
    });
    try {
      room.start();
      rng.mockClear();
      room.playerChat('How is it going?', 1);
      room.sticker('tea');
      expect(rng).not.toHaveBeenCalled();
    } finally {
      room.close();
    }
  });

  it('stores how each AI line was made, without sending it to the client (Appendix D.4)', async () => {
    const dialogue = loadDialogueConfig('global');
    dialogue.settings = { ...dialogue.settings, conversationFrequency: 1, seatCooldownMs: 0, tableCooldownMs: 0, stickerFrequency: 0 };
    const { server, client } = await joinGame(new NoLlm(), 'device-label', dialogue);
    client.send({ type: 'chat', text: '你好', target: 1 });
    const line = await client.next((m): m is Extract<ServerMessage, { type: 'chat' }> => m.type === 'chat' && m.entry.kind === 'ai');
    expect(line.entry).not.toHaveProperty('aiSource');
    await expect.poll(() => server.services.db.query<{ ai_source: string }>("SELECT ai_source FROM chat_log WHERE kind = 'ai'")).toContainEqual({ ai_source: 'template' });
    const player = await server.services.db.query<{ ai_source: string | null }>("SELECT ai_source FROM chat_log WHERE kind = 'player'");
    expect(player).toEqual([{ ai_source: null }]);
  });

  it('every personality has its own template lines, clean and in the right language', async () => {
    const { personalities } = loadDialogueConfig('global').roster;
    const moderator = new LocalModerator(loadDialogueConfig('global').blocklist, 60);
    const china = loadDialogueConfig('china').roster.personalities;
    expect(personalities.length).toBe(10);
    for (const p of personalities) {
      for (const [lines, zh] of [[p.templates, true], [p.templatesEn, false]] as const) {
        expect(Object.keys(lines ?? {}).length).toBeGreaterThanOrEqual(8);
        for (const set of Object.values(lines ?? {})) {
          for (const line of [...set!.mild, ...(set!.spicy ?? [])]) {
            expect((await moderator.check(line.replaceAll(/\{\w+\}/g, 'Li'), 'aiLine')).allowed, line).toBe(true);
            expect(/[\u4e00-\u9fff]/.test(line), line).toBe(zh);
            expect(line.match(/\{(\w+)\}/g)?.every((x) => ['{subject}', '{object}', '{player}', '{fan}'].includes(x)) ?? true, line).toBe(true);
          }
        }
      }
    }
    for (const p of china) for (const set of Object.values(p.templates ?? {})) expect(set!.spicy).toBeUndefined();
  });

  it('the China build uses its own toned-down personality prompts (Appendix D.4)', () => {
    const global = loadDialogueConfig('global').roster.personalities;
    const china = loadDialogueConfig('china').roster.personalities;
    expect(china.map((p) => p.id)).toEqual(global.map((p) => p.id));
    for (const p of china) expect(p.trashTalk).toBeLessThanOrEqual(0.4);
    expect(china.find((p) => p.id === 'sarcastic')!.systemPrompt).not.toBe(global.find((p) => p.id === 'sarcastic')!.systemPrompt);
    expect(JSON.stringify(china.map((p) => [p.systemPrompt, p.conversationStyle]))).not.toMatch(/狠话|挑衅|挖苦|不活了|记仇/);
  });

  it('seats persistent characters from the roster with their personality', async () => {
    const { table, welcome } = await joinGame(new FakeLlm());
    const ai = table.table.seats.filter((s) => !s.isHuman);
    expect(ai).toHaveLength(3);
    for (const s of ai) expect(s.personality).toBeTruthy();
    expect(welcome.banterLevel).toBe('spicy');
    expect(welcome.catalog.quickPhrases).toEqual(DEFAULT_QUICK_PHRASES.map(({ id, text }) => ({ id, text })));
    expect(welcome.catalog.stickers.length).toBeGreaterThan(5);
  });
});

describe('player chat (PRD §7.1)', () => {
  it('reaches the addressed character, who answers through the LLM', async () => {
    const llm = new FakeLlm();
    const { client } = await joinGame(llm);
    client.send({ type: 'chat', text: '老板你今天手气怎么样？', target: 2 });

    const echo = await client.next(isChat((e) => e.kind === 'player'));
    expect(echo.entry).toMatchObject({ seat: 0, text: '老板你今天手气怎么样？', target: 2 });
    const reply = await client.next(isChat((e) => e.kind === 'ai' && e.seat === 2 && e.text === '你好呀'));
    expect(reply.entry.target).toBe(0);

    const req = llm.requests.find((r) => r.user.includes('对你说'))!;
    expect(req.tier).toBe('highValue');
    expect(req.user.split('老板你今天手气怎么样？')).toHaveLength(2);
    expect(req.user).toContain('target 填 "0"');
    expect(req.user + req.system).not.toMatch(/[1-9][万条筒]/); // no tiles of any hand
  });

  it('blocks abusive messages before anyone sees them, then suspends repeat offenders', async () => {
    const llm = new FakeLlm();
    const dialogue = loadDialogueConfig('global');
    dialogue.chat = { ...dialogue.chat, minIntervalMs: 0, perMinute: 100, violationsBeforeSuspension: 3 };
    const { client } = await joinGame(llm, 'device-chat-2', dialogue);

    for (let i = 0; i < 2; i++) {
      client.send({ type: 'chat', text: '去死吧' });
      expect((await client.next(isRejected)).reason).toBe('blocked');
    }
    client.send({ type: 'chat', text: '你 去 死' });
    expect((await client.next(isRejected)).reason).toBe('suspended');
    client.send({ type: 'chat', text: '你好' });
    expect((await client.next(isRejected)).reason).toBe('suspended');

    expect(client.messages.some((m) => m.type === 'chat' && m.entry.kind === 'player')).toBe(false);
    expect(llm.requests.some((r) => r.user.includes('去死'))).toBe(false);
  });

  it('rate-limits rapid messages', async () => {
    const { client } = await joinGame(new FakeLlm(), 'device-chat-3');
    client.send({ type: 'chat', text: '第一句' });
    client.send({ type: 'chat', text: '第二句' });
    expect((await client.next(isRejected)).reason).toBe('rateLimited');
  });

  it('quick phrases and stickers are shown at the table', async () => {
    const dialogue = loadDialogueConfig('global');
    dialogue.chat = { ...dialogue.chat, minIntervalMs: 0 };
    const { client } = await joinGame(new FakeLlm(), 'device-chat-4', dialogue);
    client.send({ type: 'quickPhrase', id: 'hurry' });
    expect((await client.next(isChat((e) => e.kind === 'quickPhrase'))).entry.text).toBe(DEFAULT_QUICK_PHRASES[0].text);
    client.send({ type: 'sticker', id: 'laugh' });
    expect((await client.next(isChat((e) => e.kind === 'sticker'))).entry.sticker).toBe('laugh');
  });

  it('"quiet" banter answers with templates only — no LLM calls', async () => {
    const llm = new FakeLlm();
    const server = await startServer(CALM, { llm });
    const client = await Client.connect(server);
    await client.hello('device-quiet');
    client.send({ type: 'setBanter', level: 'quiet' });
    await client.next((m): m is Extract<ServerMessage, { type: 'banter' }> => m.type === 'banter');
    client.send({ type: 'startGame', options: { private: { baseScore: 0, handsPerGame: 1 } } });
    await client.next(isTable);
    client.send({ type: 'chat', text: '你们好', target: 1 });
    await client.next(isChat((e) => e.kind === 'ai' && e.seat === 1));
    expect(llm.requests).toHaveLength(0);

    // The setting is remembered for the player.
    const again = await Client.connect(server);
    expect((await again.hello('device-quiet')).banterLevel).toBe('quiet');
  });
});

describe('TableTalk', () => {
  function delayedTable(aiReplyChance = 0, roll = 0.2, llmTimeoutMs = 6000) {
    const { settings, roster } = loadDialogueConfig('global');
    const hand = createHand({ ruleSet: DEFAULT_RULESET, baseScore: 1, seed: 1, dealer: 0 });
    const signals: (AbortSignal | undefined)[] = [];
    const releases: ((text: string) => void)[] = [];
    const llm: LlmProvider = {
      name: 'delayed',
      generate: (_, signal) => new Promise((resolve) => {
        signals.push(signal);
        releases.push((text) => resolve({ text, target: 'table', sticker: 'none' }));
      }),
    };
    const talk = new TableTalk({
      speakers: ([1, 2] as Seat[]).map((seat) => ({
        seat, character: roster.characters[seat], personality: { ...roster.personalities[0], talkFrequency: 1 },
      })),
      humanSeat: 0, idleEveryDiscards: 9, llm, llmTimeoutMs, moderator: new LocalModerator(),
      settings: { ...settings, aiReplyChance, stickerFrequency: 0 },
      rng: () => roll, level: () => 'spicy', nameOf: (s) => `P${s}`, viewFor: (s) => viewFor(hand, s),
      version: () => 0, handIndex: () => 0, emit: () => {},
    });
    return { talk, releases, signals, lines: () => talk.chatLog.filter((e) => e.kind === 'ai') };
  }

  it('rejects a late result even if a busy event loop delays the timeout callback', async () => {
    vi.useFakeTimers();
    const { talk, releases, lines } = delayedTable();
    try {
      talk.onPlayerChat('Tea?', 1);
      vi.setSystemTime(Date.now() + 6100);
      releases[0]('Late tea');
      await vi.runAllTimersAsync();
      expect(lines()).toHaveLength(1);
      expect(lines()[0].text).not.toBe('Late tea');
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('stops obsolete generation without cancelling another conversation', async () => {
    vi.useFakeTimers();
    const { talk, signals, lines } = delayedTable();
    try {
      talk.onPlayerChat('Tea?', 1);
      talk.onPlayerChat('Juice?', 1, 3);
      talk.onPlayerChat('Coffee?', 1);
      expect(signals.map((s) => s?.aborted)).toEqual([true, false, false]);
      await vi.advanceTimersByTimeAsync(6001);
      expect(signals.every((s) => s?.aborted)).toBe(true);
      await vi.runAllTimersAsync();
      expect(lines()).toHaveLength(2);
      talk.onPlayerChat('Water?', 2);
      talk.dispose();
      expect(signals.at(-1)?.aborted).toBe(true);
      await Promise.all(talk.pending);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('drops superseded requests and queued answers without delaying another player', async () => {
    vi.useFakeTimers();
    const { talk, releases, lines } = delayedTable();
    try {
      talk.onPlayerChat('How is your luck?', 1);
      talk.onPlayerChat('Tea?', 1, 3);
      releases[1]('Yes please');
      await vi.advanceTimersByTimeAsync(1);
      talk.onPlayerChat('Hungry?', 1);
      releases[0]('Lucky');
      releases[2]('Starving');
      await vi.advanceTimersByTimeAsync(1);
      talk.onPlayerChat('What about noodles?', 1);
      releases[3]('Love noodles');
      await vi.runAllTimersAsync();
      expect(lines().map((e) => e.text)).toEqual(['Yes please', 'Love noodles']);
      expect(lines()[1].at - lines()[0].at).toBe(1200);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('lets a player interrupt pending background reactions', async () => {
    vi.useFakeTimers();
    const { talk, releases, lines } = delayedTable(0, 0.01);
    try {
      talk.onEvents([{ type: 'dingqueRevealed', voids: [0, 1, 2, 0] }]);
      expect(releases).toHaveLength(2);
      talk.onPlayerChat('Tea?', 1);
      releases[2]('Yes please');
      releases[0]('Voids are in');
      releases[1]('Time to play');
      await vi.runAllTimersAsync();
      expect(lines().map((e) => e.text)).toEqual(['Yes please']);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('prioritizes a direct question over that speaker’s unfinished win reaction', async () => {
    vi.useFakeTimers();
    const { talk, releases, lines } = delayedTable(0, 0.01);
    try {
      talk.onEvents([{ type: 'win', payments: [], win: { seat: 0, selfDraw: true, tile: 2, fan: 4,
        patterns: ['qingYiSe'], score: 16, order: 1, hand: [], melds: [] } }]);
      talk.onPlayerChat('Tea?', 1);
      releases[0]('Old reaction');
      releases[1]('Other reaction');
      releases[2]('Yes please');
      await vi.runAllTimersAsync();
      expect(lines().map((e) => e.text)).toEqual(['Other reaction', 'Yes please']);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('falls back once per relevant request even when the provider returns after the deadline', async () => {
    vi.useFakeTimers();
    const { talk, releases, lines } = delayedTable();
    try {
      talk.onPlayerChat('Tea?', 1);
      talk.onPlayerChat('Coffee?', 1);
      talk.onPlayerChat('Water?', 2);
      await vi.advanceTimersByTimeAsync(5999);
      expect(lines()).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1900);
      expect(talk.pending.size).toBe(0);
      expect(lines().map((e) => e.seat)).toEqual([1, 2]);
      expect(lines()[0].text).not.toBe(lines()[1].text);
      expect(lines()[1].at - lines()[0].at).toBe(1200);
      releases.forEach((release) => release('Late answer'));
      await vi.runAllTimersAsync();
      expect(lines()).toHaveLength(2);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('expires replies during generation and while waiting for a slot even on a stationary board', async () => {
    vi.useFakeTimers();
    const { talk, releases, lines } = delayedTable(0, 0.2, 8000);
    try {
      talk.onPlayerChat('Tea?', 1);
      talk.onPlayerChat('Coffee?', 2);
      talk.onPlayerChat('Water?', 1, 3);
      await vi.advanceTimersByTimeAsync(7500);
      releases[0]('Tea please');
      releases[1]('Coffee please');
      await vi.advanceTimersByTimeAsync(600);
      releases[2]('Water please');
      await vi.runAllTimersAsync();
      expect(lines().map((e) => e.text)).toEqual(['Tea please']);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('cancels an AI follow-up interrupted after generation has started', async () => {
    vi.useFakeTimers();
    const { talk, releases, lines } = delayedTable(1);
    try {
      talk.onPlayerChat('Tea?', 1);
      releases[0]('Yes please');
      await vi.advanceTimersByTimeAsync(2600);
      expect(releases).toHaveLength(2);
      talk.onPlayerChat('New topic', 2, 3);
      releases[1]('Tea for me too');
      releases[2]('Go ahead');
      await vi.runAllTimersAsync();
      expect(lines().map((e) => e.text)).toEqual(['Yes please', 'Go ahead']);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it.each([false, true])('waits for table cooldown before a single reply, interrupted=%s', async (interrupted) => {
    const { settings, roster } = loadDialogueConfig('global');
    const hand = createHand({ ruleSet: DEFAULT_RULESET, baseScore: 1, seed: 1, dealer: 0 });
    const llm = new FakeLlm((req) => ({ text: req.user.includes('<player_message>') ? '这把我包了' : '先别急', target: 'table', sticker: 'none' }));
    const talk = new TableTalk({
      speakers: ([1, 2] as Seat[]).map((seat) => ({
        seat, character: roster.characters[seat], personality: { ...roster.personalities[0], talkFrequency: 1 },
      })),
      humanSeat: 0, idleEveryDiscards: 9, llm, moderator: new LocalModerator(),
      settings: { ...settings, aiReplyChance: 1, stickerFrequency: 0, maxSpeakersPerTrigger: 1 },
      rng: () => 0.2, level: () => 'spicy', nameOf: (s) => `P${s}`, viewFor: (s) => viewFor(hand, s),
      version: () => 0, handIndex: () => 0, emit: () => {},
    });
    vi.useFakeTimers();
    try {
      talk.onPlayerChat('有把握吗？', 1);
      await Promise.all([...talk.pending]);
      await vi.advanceTimersByTimeAsync(settings.tableCooldownMs - 1);
      expect(talk.chatLog.map((e) => e.seat)).toEqual([0, 1]);
      expect(llm.requests).toHaveLength(1);
      if (interrupted) talk.onSticker('tea');
      await vi.runAllTimersAsync();
      expect(talk.chatLog.filter((e) => e.kind === 'ai').map((e) => e.seat)).toEqual(interrupted ? [1] : [1, 2]);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('keeps the hand and recipient of each turn across a restart and cancels stale replies', async () => {
    const { settings, roster } = loadDialogueConfig('global');
    const character = roster.characters[0];
    const personality = roster.personalities.find((p) => p.id === character.personalityId)!;
    const hand = createHand({ ruleSet: DEFAULT_RULESET, baseScore: 1, seed: 1, dealer: 0 });
    const llm = new FakeLlm();
    let index = 0;
    const create = () => new TableTalk({
      speakers: [{ seat: 1, character, personality }], humanSeat: 0, idleEveryDiscards: 100,
      settings: { ...settings, conversationFrequency: 0, stickerFrequency: 0, aiReplyChance: 0 },
      llm, moderator: new LocalModerator(), rng: () => 0.5, level: () => 'mild',
      nameOf: (s) => `P${s}`, viewFor: (s) => viewFor(hand, s),
      version: () => 0, handIndex: () => index, emit: () => {},
    });
    vi.useFakeTimers();
    const first = create();
    const second = create();
    try {
      first.onPlayerChat('我请你吃橘子', 1, 2);
      await Promise.all([...first.pending]);
      index++;
      first.onHandStart();
      await vi.runAllTimersAsync();
      expect(first.chatLog).toHaveLength(1);
      second.restoreLog(first.savedChat);
      second.onPlayerChat('我请你喝茶', 1);
      second.onPlayerChat('刚才谁请你喝茶？', 1, 2);
      await Promise.all([...second.pending]);
      const prompt = llm.requests.at(-1)!.user;
      expect(prompt).toContain('[第1局] 座位2 P2（真人玩家） → 座位1：我请你吃橘子');
      expect(prompt).toContain('[第2局] 座位0 P0（真人玩家） → 座位1：我请你喝茶');
    } finally {
      first.dispose();
      second.dispose();
      vi.useRealTimers();
    }
  });

  it('falls back when a model repeats its last long reply to a follow-up', async () => {
    const { settings, roster } = loadDialogueConfig('global');
    const character = roster.characters[0];
    const personality = roster.personalities.find((p) => p.id === character.personalityId)!;
    const hand = createHand({ ruleSet: DEFAULT_RULESET, baseScore: 1, seed: 1, dealer: 0 });
    const text = '这杯茶就等你请了。';
    const llm = new FakeLlm(() => ({ text, target: '0', sticker: 'tea' }));
    const talk = new TableTalk({
      speakers: [{ seat: 1, character, personality }], humanSeat: 0, idleEveryDiscards: 100,
      settings: { ...settings, aiReplyChance: 0, stickerFrequency: 0 }, llm, moderator: new LocalModerator(),
      rng: () => 0.5, level: () => 'mild', nameOf: (s) => `P${s}`, viewFor: (s) => viewFor(hand, s),
      version: () => 0, handIndex: () => 0, emit: () => {},
    });
    talk.restoreLog([{ id: 1, at: 1, kind: 'ai', seat: 1, target: 0, text, sticker: null }]);
    vi.useFakeTimers();
    try {
      talk.onPlayerChat('冰的还是热的？', 1);
      await Promise.all([...talk.pending]);
      await vi.runAllTimersAsync();
      expect(llm.requests).toHaveLength(1);
      expect(talk.chatLog[2]).toMatchObject({ kind: 'ai', seat: 1, target: 0, text: expect.any(String) });
      expect(talk.chatLog[2].text).not.toBe(text);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('drops a queued in-play reaction at settlement but keeps the final action', async () => {
    const { settings, roster } = loadDialogueConfig('global');
    const hand = createHand({ ruleSet: DEFAULT_RULESET, baseScore: 1, seed: 1, dealer: 0 });
    let version = 10;
    const llm = new FakeLlm((req) => ({
      text: req.user.includes('自摸') ? '自摸了' : '刚碰了', target: 'table', sticker: 'none',
    }));
    const talk = new TableTalk({
      speakers: [{ seat: 1, character: roster.characters[0], personality: { ...roster.personalities[0], talkFrequency: 1 } }],
      humanSeat: 0, idleEveryDiscards: 9, llm, moderator: new LocalModerator(),
      settings: { ...settings, seatCooldownMs: 0, aiReplyChance: 0, stickerFrequency: 0 },
      rng: () => 0, level: () => 'spicy', nameOf: (s) => `P${s}`, viewFor: (s) => viewFor(hand, s),
      version: () => version, handIndex: () => 0, emit: () => {},
    });
    vi.useFakeTimers();
    try {
      talk.onEvents([{ type: 'pong', seat: 1, from: 2, tile: 4 }]);
      await Promise.all([...talk.pending]);
      version++;
      hand.phase = 'ended';
      talk.onEvents([
        { type: 'win', payments: [], win: { seat: 1, selfDraw: true, tile: 2, fan: 4, patterns: ['qingYiSe'],
          score: 16, order: 2, hand: [], melds: [] } },
        { type: 'handEnd', result: { reason: 'threeWon', wins: [], payments: [], deltas: [0, 0, 0, 0] } },
      ]);
      await Promise.all([...talk.pending]);
      await vi.runAllTimersAsync();
      expect(llm.requests).toHaveLength(2);
      expect(talk.chatLog.map((e) => e.text)).toEqual(['自摸了']);
    } finally {
      talk.dispose();
      vi.useRealTimers();
    }
  });

  it('drops an LLM line that arrives after its moment has passed (PRD §6.4)', async () => {
    let release!: (r: DialogueReply) => void;
    const slow: LlmProvider = { name: 'slow', generate: () => new Promise((r) => (release = r)) };
    let version = 0;
    const hand = createHand({ ruleSet: DEFAULT_RULESET, baseScore: 1, seed: 1, dealer: 0 });
    const emitted: ChatEntry[] = [];
    const speakers: Speaker[] = ([1, 2, 3] as Seat[]).map((seat) => ({
      seat,
      character: { id: `c${seat}`, name: `C${seat}`, avatar: '🙂', personalityId: 'p', weight: 1, enabled: true },
      personality: {
        id: 'p', name: 'p', description: '', systemPrompt: '', conversationStyle: '',
        trashTalk: 0.5, talkFrequency: 0, bluffTendency: 0, stickerTendency: 0, stickers: [], weight: 1, enabled: true,
      },
    }));
    const talk = new TableTalk({
      speakers,
      humanSeat: 0,
      settings: loadDialogueConfig('global').settings,
      idleEveryDiscards: 100,
      llm: slow,
      moderator: new LocalModerator(),
      rng: createRng(1),
      level: () => 'spicy',
      nameOf: (s) => `P${s}`,
      viewFor: (s) => viewFor(hand, s),
      version: () => version,
      handIndex: () => 0,
      emit: (e) => emitted.push(e),
    });
    talk.onPlayerChat('在吗？', 1);
    expect(emitted.map((e) => e.kind)).toEqual(['player']);
    version += 20; // the game moved on
    release({ text: '在的', target: '0', sticker: 'none' });
    await Promise.all([...talk.pending]);
    await new Promise((r) => setTimeout(r, 50));
    expect(emitted.map((e) => e.kind)).toEqual(['player']);
    talk.dispose();
  });
});

it('forwards cancellation to HTTP without refunding the dispatched request', async () => {
  const provider = new OpenAiCompatibleLlm({
    baseUrl: 'https://example.invalid', apiKey: 'test', routineModel: 'a', highValueModel: 'b', timeoutMs: 6000,
  });
  const llm = new BudgetedLlm(provider, 1);
  const request: DialogueRequest = { tier: 'routine', system: 'SYSTEM', user: 'USER' };
  const controller = new AbortController();
  const fetchMock = vi.fn((_: string, options: RequestInit) => new Promise<Response>((_, reject) => {
    options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true });
  }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const pending = llm.generate(request, controller.signal);
    controller.abort();
    expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(await pending).toBeNull();
    expect(await llm.generate(request)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('Claude provider request shape', () => {
  function stubClient(result: unknown) {
    const calls: { params: Record<string, unknown>; options: unknown }[] = [];
    const client = {
      beta: {
        messages: {
          parse: async (params: Record<string, unknown>, options: unknown) => {
            calls.push({ params, options });
            if (result instanceof Error) throw result;
            return result;
          },
        },
      },
    } as unknown as Anthropic;
    return { client, calls };
  }
  const req = (tier: DialogueRequest['tier']): DialogueRequest => ({ tier, system: 'SYSTEM', user: 'USER' });
  const ok = { stop_reason: 'end_turn', parsed_output: { text: '好', target: 'table', sticker: 'none' } };

  it('routine lines use the small model with a cached system prompt', async () => {
    const { client, calls } = stubClient(ok);
    const llm = new AnthropicLlm({ routine: 'claude-haiku-4-5', highValue: 'claude-opus-5-5' }, 5000, client);
    expect(await llm.generate(req('routine'))).toEqual(ok.parsed_output);
    const p = calls[0].params;
    expect(p.model).toBe('claude-haiku-4-5');
    expect(p.system).toEqual([{ type: 'text', text: 'SYSTEM', cache_control: { type: 'ephemeral' } }]);
    expect(p).not.toHaveProperty('fallbacks');
    expect((p.output_config as Record<string, unknown>).effort).toBeUndefined();
    expect(calls[0].options).toEqual({ timeout: 5000 });
  });

  it('high-value lines use the larger model at low effort with refusal fallbacks', async () => {
    const { client, calls } = stubClient(ok);
    const llm = new AnthropicLlm({ routine: 'claude-haiku-4-5', highValue: 'claude-opus-5-5' }, 5000, client);
    const { signal } = new AbortController();
    await llm.generate(req('highValue'), signal);
    expect(calls[0].options).toEqual({ timeout: 5000, signal });
    const p = calls[0].params;
    expect(p.model).toBe('claude-opus-5-5');
    expect((p.output_config as Record<string, unknown>).effort).toBe('low');
    expect(p.fallbacks).toBe('default');
    expect(p.betas).toEqual(['server-side-fallback-2026-07-01']);
  });

  it('a refusal yields no line', async () => {
    const { client } = stubClient({ stop_reason: 'refusal', parsed_output: null });
    expect(await new AnthropicLlm({ routine: 'a', highValue: 'b' }, 1000, client).generate(req('routine'))).toBeNull();
  });

  it('bad credentials disable the provider instead of retrying every line', async () => {
    const error = new Anthropic.AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers());
    const { client, calls } = stubClient(error);
    const llm = new AnthropicLlm({ routine: 'a', highValue: 'b' }, 1000, client);
    expect(await llm.generate(req('routine'))).toBeNull();
    expect(await llm.generate(req('routine'))).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('regional config (Appendix D.4)', () => {
  it('the China build defaults to mild banter and caps trash talk', () => {
    const china = loadDialogueConfig('china');
    expect(china.defaultBanter).toBe('mild');
    expect(china.settings.trashTalkIntensity).toBeLessThanOrEqual(0.4);
    expect(loadDialogueConfig('global').defaultBanter).toBe('spicy');
  });

  it('falls back to template-only dialogue when no provider can be configured', () => {
    expect(createLlmProvider(loadDialogueConfig('china'), {}).name).toBe('none');
    expect(createLlmProvider(loadDialogueConfig('global'), { LLM_PROVIDER: 'none' }).name).toBe('none');
    expect(createLlmProvider(loadDialogueConfig('china'), { LLM_API_KEY: 'k' }).name).toBe('openai-compatible');
  });
});
