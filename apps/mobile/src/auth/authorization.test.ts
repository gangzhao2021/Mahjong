import { afterEach, expect, it, vi } from 'vitest';
import { authorize, wechatRequest } from './authorization';

afterEach(() => { vi.useRealTimers(); });

function request() {
  const remove = vi.fn();
  let receive!: (result: { state: string; errorCode: number; code?: string }) => void;
  const sdk = {
    addListener: (_: string, handler: typeof receive) => { receive = handler; return { remove }; },
    sendAuthRequest: vi.fn(async () => true),
  };
  const controller = new AbortController();
  const result = authorize((signal) => wechatRequest(sdk as unknown as Parameters<typeof wechatRequest>[0], 'current', signal), controller.signal);
  return { result, receive, remove, controller };
}

it('accepts only the current WeChat callback and cleans up once', async () => {
  const { result, receive, remove } = request();
  receive({ state: 'old', errorCode: 0, code: 'wrong' });
  receive({ state: '', errorCode: 0, code: 'missing-state' });
  receive({ state: 'current', errorCode: 0, code: 'correct' });
  receive({ state: 'current', errorCode: 0, code: 'repeat' });
  expect(await result).toEqual({ code: 'correct' });
  expect(remove).toHaveBeenCalledOnce();
});

it('separates cancellation, denial, missing credentials and abandonment', async () => {
  const cancelled = request();
  cancelled.receive({ state: 'current', errorCode: -2 });
  expect(await cancelled.result).toBeNull();
  const denied = request();
  denied.receive({ state: 'current', errorCode: -4 });
  await expect(denied.result).rejects.toMatchObject({ reason: 'denied' });
  const missing = request();
  missing.receive({ state: 'current', errorCode: 0 });
  await expect(missing.result).rejects.toMatchObject({ reason: 'failed' });
  const left = request();
  left.controller.abort();
  expect(await left.result).toBeNull();
  for (const r of [cancelled, denied, missing, left]) expect(r.remove).toHaveBeenCalledOnce();
});

it('releases the listener on timeout and discards late authorization', async () => {
  vi.useFakeTimers();
  const { result, remove, receive } = request();
  const failed = expect(result).rejects.toMatchObject({ reason: 'timeout' });
  await vi.advanceTimersByTimeAsync(90_000);
  receive({ state: 'current', errorCode: 0, code: 'late' });
  await failed;
  expect(remove).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
