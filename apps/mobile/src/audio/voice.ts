/**
 * Speech with the system voice: "碰 / 杠 / 胡 / 自摸" callouts, each discard's name ("三万", "幺鸡")
 * and the AI characters' table talk (settings: voice callouts, call out discards, AI voice). No
 * recordings needed; every AI speaks in its own voice and the master mute silences all of it.
 */
import { suitOf, type GameEvent, type Seat } from '@mahjong/engine';
import type { SeatInfo } from '@mahjong/protocol';
import * as Speech from 'expo-speech';
import type { LocalChatEntry } from '../net/useGame';
import { getLocale, T } from '../strings';
import { canSpeak, onSilence, setSpeaking } from './sound';

type Kind = 'chat' | 'tile' | 'call' | 'win';
const priority = { chat: 0, tile: 1, call: 2, win: 3 };
let current: { kind: Kind; seat: Seat } | null = null;
let stopping: Promise<void> | undefined;
let watchdog: ReturnType<typeof setTimeout> | undefined;

function stopSpeech() {
  if (!current) return;
  current = null;
  clearTimeout(watchdog);
  setSpeaking(false);
  if (!stopping) {
    const task = Speech.stop().catch(() => undefined);
    stopping = task;
    void task.then(() => { if (stopping === task) stopping = undefined; });
  }
}

onSilence(stopSpeech);

export function checkVoice(callouts: boolean, tiles: boolean, ai: boolean, blocked: Seat[]) {
  if (!current) return;
  if (current.kind === 'chat' ? !ai || blocked.includes(current.seat) : current.kind === 'tile' ? !tiles : !callouts) stopSpeech();
}

/** Keep at most one line. An old completion must never release the next speaker. */
export function say(kind: Kind, seat: Seat, text: string, voice: { pitch: number; rate: number }) {
  if (!canSpeak() || (current && priority[kind] <= priority[current.kind])) return;
  stopSpeech();
  const line = { kind, seat };
  current = line;
  const finish = () => {
    if (current !== line) return;
    current = null;
    clearTimeout(watchdog);
    setSpeaking(false);
  };
  const start = () => {
    if (current !== line) return;
    if (!canSpeak()) return finish();
    clearTimeout(watchdog);
    watchdog = setTimeout(stopSpeech, kind === 'chat' ? 12000 : 3500);
    setSpeaking(true);
    try {
      Speech.speak(text, {
        ...voice, language: getLocale() === 'zh' ? 'zh-CN' : 'en-US',
        onDone: finish, onStopped: finish, onError: finish,
      });
    } catch {
      finish();
    }
  };
  if (stopping) {
    watchdog = setTimeout(() => { stopping = undefined; finish(); }, 500);
    void stopping.then(start);
  } else start();
}

// Names that read as women's get a higher voice; the system has one voice per language,
// so pitch and pace are what tell the characters apart.
const FEMININE = /[姐妹美婆姨凤甜娘妞]/;

/** A steady pitch and pace per character, so the same AI always sounds the same. */
export function characterVoice(name: string): { pitch: number; rate: number } {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const spread = (h % 1000) / 1000;
  const pitch = FEMININE.test(name) ? 1.2 + spread * 0.2 : 0.75 + spread * 0.3;
  const rate = 0.95 + (((h >>> 10) % 1000) / 1000) * 0.25;
  return { pitch, rate };
}

function spoken(e: GameEvent): { seat: Seat; text: string; skippable: boolean } | null {
  switch (e.type) {
    case 'discard':
      return { seat: e.seat, text: T.tileSpoken((e.tile % 9) + 1, suitOf(e.tile)), skippable: true };
    case 'pong':
      return { seat: e.seat, text: T.pong, skippable: false };
    case 'kong':
      return { seat: e.seat, text: T.kong, skippable: false };
    case 'win':
      return { seat: e.win.seat, text: e.win.selfDraw ? T.zimo : T.hu, skippable: false };
    default:
      return null;
  }
}

export function speakMove(event: GameEvent, seats: SeatInfo[], mySeat: Seat, callouts: boolean, tiles: boolean) {
  const line = spoken(event);
  if (!line || !(line.skippable ? tiles : callouts)) return;
  const voice = line.seat === mySeat ? { pitch: 1, rate: 1.1 } : characterVoice(seats[line.seat]?.name ?? '');
  const kind = line.skippable ? 'tile' : event.type === 'win' ? 'win' : 'call';
  say(kind, line.seat, line.text, { pitch: voice.pitch, rate: voice.rate * (line.skippable ? 1.1 : 1) });
}

// Emoji are read out by name ("笑脸"), so they are dropped.
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;

export function speakChat(entry: LocalChatEntry, seats: SeatInfo[]) {
  const text = entry.text?.replace(EMOJI, '').trim();
  if (text) say('chat', entry.seat, text, characterVoice(seats[entry.seat]?.name ?? ''));
}
