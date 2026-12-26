import { afterEach, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn(async () => {}) }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: storage }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

it('starts in Chinese offline in the China build without overwriting a saved preference', async () => {
  vi.stubEnv('EXPO_PUBLIC_REGION', 'china');
  storage.getItem.mockResolvedValue('en');
  const { initLocale, changeLocale } = await import('./i18n');
  const { getLocale } = await import('./strings');
  expect(await initLocale()).toBe('zh');
  changeLocale('en');
  expect(getLocale()).toBe('zh');
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('prefers a saved language globally and only persists explicit switches', async () => {
  vi.stubEnv('EXPO_PUBLIC_REGION', 'global');
  storage.getItem.mockResolvedValue('zh');
  const { initLocale, changeLocale } = await import('./i18n');
  const { getLocale } = await import('./strings');
  expect(await initLocale()).toBe('zh');
  changeLocale('en');
  expect(getLocale()).toBe('en');
  changeLocale('zh', false);
  expect(storage.setItem).toHaveBeenCalledExactlyOnceWith('mahjong.locale', 'en');
});
