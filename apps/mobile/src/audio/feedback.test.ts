import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TableSnapshot } from '@mahjong/protocol';
import type { LocalChatEntry, TimedEvent } from '../net/useGame';
import { playSfx, pulse, settle, stopTableFeedback, updateSoundSettings, useAudioSession } from './sound';
import { consumeFeedback, newFeedbackCursor } from './tableFeedback';
import { checkVoice, say } from './voice';

let change: (state: string) => void;
let dispose: () => void;
const speak = vi.fn();
const stop = vi.fn(async () => {});
const vibrate = vi.fn(async () => {});
const stored = vi.fn(async (_key: string, _value: string) => {});
const voice = { pitch: 1, rate: 1 };
const table = { mySeat: 0, seats: [{ name: 'Player' }] } as TableSnapshot;
const prefs = { voice: true, announceTiles: true, aiVoice: true };
function player() {
  return {
    volume: 1, playing: false, currentTime: 0,
    seekTo: vi.fn(async () => {}),
    play: vi.fn(function (this: { playing: boolean }) { this.playing = true; }),
    pause: vi.fn(function (this: { playing: boolean }) { this.playing = false; }),
    remove: vi.fn(),
  };
}
const clips = new Map<string, ReturnType<typeof player>>();
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: (_: string, fn: typeof change) => {
    change = fn;
    return { remove: vi.fn() };
  } },
}));
vi.mock('react', () => ({ useEffect: (effect: () => void | (() => void)) => {
  const cleanup = effect();
  if (cleanup) dispose = cleanup;
} }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: (key: string, value: string) => stored(key, value) },
}));
vi.mock('expo-audio', () => ({
  setAudioModeAsync: async () => {},
  createAudioPlayer: (name: string) => {
    const clip = player();
    clips.set(name, clip);
    return clip;
  },
}));
vi.mock('expo-speech', () => ({ speak: (...args: unknown[]) => speak(...args), stop: () => stop() }));
vi.mock('expo-haptics', () => ({
  selectionAsync: () => vibrate(), impactAsync: () => vibrate(), ImpactFeedbackStyle: { Light: 'light' },
}));
vi.mock('./sources', () => ({
  MUSIC: 'music', SOURCES: { tap: ['tap'], hu: ['hu'], dealIn: ['dealIn'], settleWin: ['settleWin'], chat: ['chat'] },
}));
vi.mock('../strings', () => ({ getLocale: () => 'en', T: { hu: 'Win' } }));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  useAudioSession(true);
  await updateSoundSettings({ muted: false, music: true, effects: true, haptics: false });
});
afterEach(async () => {
  dispose();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
  clips.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('pauses all channels in the background, resumes only music once and honors mute', async () => {
  const music = clips.get('music')!;
  playSfx('tap');
  say('chat', 1, 'Hello', voice);
  expect(music.volume).toBeLessThan(0.35);
  change('inactive');
  change('background');
  expect(stop).toHaveBeenCalledOnce();
  expect(music.pause).toHaveBeenCalledOnce();
  expect(clips.get('tap')!.playing).toBe(false);
  change('active');
  change('active');
  expect(music.play).toHaveBeenCalledTimes(2);
  expect(music.volume).toBe(0.35);
  expect(speak).toHaveBeenCalledOnce();
  await updateSoundSettings({ muted: true });
  change('background');
  change('active');
  expect(music.playing).toBe(false);
});

it('never plays a late seek or a scheduled settlement after disabling effects', async () => {
  playSfx('tap');
  playSfx('tap');
  const clip = clips.get('tap')!;
  expect(clip.play).toHaveBeenCalledOnce();
  let finish!: () => void;
  clip.seekTo.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  vi.advanceTimersByTime(100);
  playSfx('tap');
  settle(3, 1000);
  await updateSoundSettings({ effects: false });
  await updateSoundSettings({ effects: true });
  finish();
  await vi.advanceTimersByTimeAsync(1600);
  expect(clip.play).toHaveBeenCalledOnce();
  expect(clips.has('settleWin')).toBe(false);
});

it('preempts AI talk, ignores late callbacks, and releases music after a missing callback', async () => {
  say('chat', 1, 'Hello', voice);
  say('chat', 2, 'Do not queue', voice);
  say('win', 0, 'Win', voice);
  await vi.advanceTimersByTimeAsync(0);
  expect(speak.mock.calls.map(([line]) => line)).toEqual(['Hello', 'Win']);
  speak.mock.calls[0][1].onDone();
  expect(clips.get('music')!.volume).toBe(0.12);
  await vi.advanceTimersByTimeAsync(3600);
  expect(clips.get('music')!.volume).toBe(0.35);
  say('chat', 1, 'One', voice);
  checkVoice(true, true, true, [1]);
  expect(stop).toHaveBeenCalledTimes(3);
});

it('consumes replayed, offline and stale entries silently, then prioritizes my win once', async () => {
  const events = [
    { id: 1, at: 100000, event: { type: 'win', win: { seat: 1, from: 0 } } },
    { id: 2, at: 100000, event: { type: 'win', win: { seat: 0 } } },
    { id: 3, at: 100000, event: { type: 'handEnd', result: { deltas: [4] } } },
  ] as TimedEvent[];
  const chat = [{ id: 1, localAt: 100000, kind: 'ai', text: 'Hello', seat: 1 }] as LocalChatEntry[];
  const cursor = newFeedbackCursor([], []);
  consumeFeedback(newFeedbackCursor(events, chat), events, chat, table, prefs, true);
  consumeFeedback(cursor, events, chat, table, prefs, false);
  consumeFeedback(cursor, events, chat, table, prefs, true);
  consumeFeedback(newFeedbackCursor([], []), [], [{ ...chat[0], localAt: 0 }], table, prefs, true);
  expect(speak).not.toHaveBeenCalled();
  const live = newFeedbackCursor([], []);
  consumeFeedback(live, events, chat, table, prefs, true);
  consumeFeedback(live, events, chat, table, prefs, true);
  expect(speak).toHaveBeenCalledOnce();
  expect(clips.has('dealIn')).toBe(false);
  expect(clips.get('hu')!.play).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1499);
  expect(clips.has('settleWin')).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(clips.get('settleWin')!.play).toHaveBeenCalledOnce();
  settle(3, 500);
  stopTableFeedback();
  await vi.advanceTimersByTimeAsync(500);
  expect(clips.get('settleWin')!.play).toHaveBeenCalledOnce();
});

it('keeps haptics opt-in, independent of mute, throttled and foreground only', async () => {
  pulse('select');
  expect(vibrate).not.toHaveBeenCalled();
  await updateSoundSettings({ muted: true, haptics: true });
  pulse('select');
  expect(vibrate).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(100);
  pulse('confirm');
  change('background');
  vi.advanceTimersByTime(100);
  pulse('confirm');
  expect(vibrate).toHaveBeenCalledTimes(2);
});

it('keeps the latest sound preferences after rapid changes', async () => {
  await Promise.all([
    updateSoundSettings({ music: false }),
    updateSoundSettings({ muted: true }),
    updateSoundSettings({ music: true }),
  ]);
  expect(JSON.parse(stored.mock.calls.at(-1)![1])).toMatchObject({ muted: true, music: true });
  expect(clips.get('music')!.playing).toBe(false);
});
