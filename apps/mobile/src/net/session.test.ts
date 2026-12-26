import { beforeEach, expect, it, vi } from 'vitest';
import { getDeviceId, GuestStorageError } from './deviceId';
import { loadToken, saveToken } from './session';

const storage = vi.hoisted(() => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: vi.fn(async (key: string) => data.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => { data.set(key, value); }),
    removeItem: vi.fn(async (key: string) => { data.delete(key); }),
  };
});
vi.mock('@react-native-async-storage/async-storage', () => ({ default: storage }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new-guest' }));
vi.mock('expo-secure-store', () => ({}));

beforeEach(() => {
  storage.data.clear();
  vi.clearAllMocks();
});

it('never creates another guest when storage fails or the guest button is pressed twice', async () => {
  storage.getItem.mockRejectedValueOnce(new Error('locked'));
  await expect(getDeviceId()).rejects.toThrow(GuestStorageError);
  expect(storage.setItem).not.toHaveBeenCalled();
  storage.setItem.mockRejectedValueOnce(new Error('full'));
  await expect(getDeviceId()).rejects.toThrow(GuestStorageError);
  expect(await Promise.all([getDeviceId(), getDeviceId()])).toEqual(['d_newguest', 'd_newguest']);
  expect(storage.setItem).toHaveBeenCalledTimes(2);
});

it('orders pending writes and ignores a stale logout after switching accounts', async () => {
  await Promise.all([saveToken('A'), saveToken(null, 'A'), saveToken('B')]);
  await saveToken(null, 'A');
  expect(await loadToken()).toBe('B');
  await saveToken(null, 'B');
  expect(await loadToken()).toBeNull();
});

it('surfaces failed writes without poisoning the next sign-in', async () => {
  storage.setItem.mockRejectedValueOnce(new Error('full'));
  await expect(saveToken('A')).rejects.toThrow('full');
  await saveToken('B');
  expect(await loadToken()).toBe('B');
});

it('keeps quick start and guest reminders independent and clears deleted accounts', async () => {
  const { getSettings, updateLobbyPreferences, clearLobbyPreferences } = await import('../settings');
  updateLobbyPreferences('first', { lastTableId: 'high' });
  updateLobbyPreferences('first', { bindReminderSnoozedUntil: 1000 });
  expect(getSettings().lobbyByPlayer.second).toBeUndefined();
  updateLobbyPreferences('second', { lastTableId: 'practice' });
  expect(getSettings().lobbyByPlayer.first).toEqual({ lastTableId: 'high', bindReminderSnoozedUntil: 1000 });
  clearLobbyPreferences('first');
  expect(getSettings().lobbyByPlayer).toEqual({ second: { lastTableId: 'practice' } });
});
