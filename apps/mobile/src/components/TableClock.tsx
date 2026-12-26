import type { TableSnapshot, TimerKind } from '@mahjong/protocol';
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useCueSounds } from '../audio/cues';
import { createCountdown } from './countdown';

const Clock = createContext<{ kind: TimerKind; seconds: number } | null>(null);

export function useSeconds(kind: 'turn' | 'claim' | 'nextHand') {
  const clock = useContext(Clock);
  if (!clock) return null;
  const visible = kind === 'turn' ? clock.kind !== 'nextHand' : clock.kind === kind;
  return visible ? clock.seconds : null;
}

/** Keep ticks below the board so only the time displays and sound cues update. */
export function TableClock({ table, receivedAt, online, children }: { table: TableSnapshot; receivedAt: number; online: boolean; children: ReactNode }) {
  const { view, autoPlay } = table;
  const timer = online ? table.timer : null;
  const remainingMs = timer?.remainingMs ?? 0;
  const clock = useMemo(() => createCountdown(remainingMs, receivedAt), [remainingMs, receivedAt]);
  const seconds = useSyncExternalStore(clock.subscribe, clock.read, clock.read);
  const kind = timer?.kind;
  const value = useMemo(() => kind ? { kind, seconds } : null, [kind, seconds]);
  const countdown = timer && timer.kind !== 'nextHand' ? seconds : null;
  useCueSounds({
    online, view, handKey: `${table.gameId}:${table.handIndex}`, countdown,
    timeRunningOut: countdown !== null && countdown <= 5 && !autoPlay, autoPlay,
  });
  return <Clock.Provider value={value}>{children}</Clock.Provider>;
}
