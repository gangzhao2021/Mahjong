import { afterEach, expect, it, vi } from 'vitest';
import { countdownAt, createCountdown } from './countdown';
import { sameDiscards } from './sameDiscards';

afterEach(() => { vi.useRealTimers(); });

it('ticks at visible second boundaries and stops at zero', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10000);
  const clock = createCountdown(2450, 10000);
  const seen: number[] = [];
  const off = clock.subscribe(() => seen.push(clock.read()));
  expect(clock.read()).toBe(3);
  vi.advanceTimersByTime(449);
  expect(seen).toEqual([]);
  vi.advanceTimersByTime(2001);
  expect(seen).toEqual([2, 1, 0]);
  expect(vi.getTimerCount()).toBe(0);
  off();
});

it('catches up after a delay and cancels the next tick on exit', () => {
  expect(countdownAt(9050, 1000, 8020)).toEqual({ seconds: 3, delay: 30 });
  vi.useFakeTimers();
  const off = createCountdown(9000, Date.now()).subscribe(vi.fn());
  off();
  expect(vi.getTimerCount()).toBe(0);
});

it('skips cloned ponds but detects claims, order and length changes', () => {
  const pond = [{ tile: 1, claimed: false }, { tile: 2, claimed: false }];
  expect(sameDiscards(pond, pond.map(d => ({ ...d })))).toBe(true);
  expect(sameDiscards(pond, [{ ...pond[0], claimed: true }, pond[1]])).toBe(false);
  expect(sameDiscards(pond, [...pond].reverse())).toBe(false);
  expect(sameDiscards(pond, pond.slice(1))).toBe(false);
});
