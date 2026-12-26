import type { GameEvent, Seat } from '@mahjong/engine';
import type { TableSnapshot } from '@mahjong/protocol';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { LocalChatEntry, TimedEvent } from '../net/useGame';
import type { Settings } from '../settings';
import { freshFeedback, playSfx, settle, stopTableFeedback, warmTableSounds } from './sound';
import { checkVoice, speakChat, speakMove } from './voice';
import { winSound } from './winSound';

function priority(event: GameEvent, seat: Seat) {
  switch (event.type) {
    case 'win': return event.win.seat === seat ? 6 : event.win.from === seat ? 5 : 4;
    case 'kong':
    case 'pong':
    case 'swapDone':
    case 'dingqueRevealed': return 3;
    case 'discard': return 2;
    case 'draw': return event.seat === seat ? 1 : 0;
    default: return 0;
  }
}

export function newFeedbackCursor(events: TimedEvent[], chat: LocalChatEntry[]) {
  return { event: events.at(-1)?.id ?? 0, chat: chat.at(-1)?.id ?? 0, winAt: -Infinity };
}

/** Collapse a burst of snapshots to the most important recent move and one settlement. */
export function consumeFeedback(cursor: ReturnType<typeof newFeedbackCursor>, events: TimedEvent[],
  chat: LocalChatEntry[], table: TableSnapshot, settings: Pick<Settings, 'voice' | 'announceTiles' | 'aiVoice'>, online: boolean) {
  const { mySeat, seats } = table;
  let move: GameEvent | undefined;
  let best = 0;
  let delta = 0;
  for (const { id, event, at } of events) {
    if (id <= cursor.event) continue;
    cursor.event = id;
    if (!online || !freshFeedback(at)) continue;
    if (event.type === 'handEnd') delta = event.result.deltas[mySeat];
    const score = priority(event, mySeat);
    if (score && score >= best) {
      best = score;
      move = event;
    }
  }
  if (move) {
    switch (move.type) {
      case 'win':
        playSfx(winSound(move.win, mySeat));
        cursor.winAt = Date.now();
        break;
      case 'kong': playSfx(move.kongType === 'concealedKong' ? 'kongRain' : 'kongWind'); break;
      case 'pong': playSfx('pong'); break;
      case 'draw': playSfx('draw', 0.7); break;
      case 'discard': playSfx('discard', move.seat === mySeat ? 1 : 0.6); break;
      case 'swapDone': playSfx('swap', 0.8); break;
      case 'dingqueRevealed': playSfx('dingque', 0.7); break;
    }
    speakMove(move, seats, mySeat, settings.voice, settings.announceTiles);
  }
  if (delta) settle(delta, Math.max(0, cursor.winAt + 1500 - Date.now()));
  const last = chat.at(-1);
  if (!last || last.id <= cursor.chat) return;
  cursor.chat = last.id;
  if (!online || last.kind !== 'ai' || !freshFeedback(last.localAt) || best >= 3 || delta) return;
  if (settings.aiVoice) speakChat(last, seats);
  else playSfx('chat', 0.5);
}

export function useTableFeedback(events: TimedEvent[], chat: LocalChatEntry[], table: TableSnapshot,
  settings: Settings, blocked: Seat[], online: boolean) {
  const cursor = useRef(newFeedbackCursor(events, chat));
  useLayoutEffect(() => {
    cursor.current.winAt = -Infinity;
    if (online) warmTableSounds();
    return stopTableFeedback;
  }, [table.gameId, table.handIndex, online]);
  useEffect(() => {
    checkVoice(settings.voice, settings.announceTiles, settings.aiVoice, blocked);
    consumeFeedback(cursor.current, events, chat, table, settings, online);
  }, [events, chat, table, settings, blocked, online]);
}
