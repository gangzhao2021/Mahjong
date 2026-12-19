import { afterEach, expect, it, vi } from 'vitest';

vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('../config', () => ({ SERVER_HTTP: 'https://mj.example.com' }));

const { reportError, setCrashReportToken } = await import('./crash');

afterEach(() => {
  setCrashReportToken(undefined);
  vi.unstubAllGlobals();
});

it('keeps errors local before consent and stops attaching credentials after logout', () => {
  const send = vi.fn().mockResolvedValue({});
  vi.stubGlobal('fetch', send);
  reportError('startup');
  expect(send).not.toHaveBeenCalled();

  setCrashReportToken('test-session');
  reportError('startup');
  expect(send.mock.calls[0][1].headers.authorization).toBe('Bearer test-session');

  setCrashReportToken(null);
  reportError('signed out');
  expect(send.mock.calls[1][1].headers).not.toHaveProperty('authorization');

  setCrashReportToken(undefined);
  reportError('remount');
  expect(send).toHaveBeenCalledTimes(2);
});
