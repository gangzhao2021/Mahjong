import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';

vi.mock('../config', () => ({ SERVER_HTTP: 'http://localhost' }));
vi.mock('../strings', () => ({ getLocale: () => 'zh' }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('bounds stalled response bodies without resubmitting a mutation', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn((_url: string, { signal }: RequestInit) => Promise.resolve({
    text: () => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('timeout')))),
  }));
  vi.stubGlobal('fetch', fetch);
  const result = expect(api.claimReward('sample')).rejects.toMatchObject({ code: 'network' });
  await vi.advanceTimersByTimeAsync(15000);
  await result;
  expect(fetch).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
