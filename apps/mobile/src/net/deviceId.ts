import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';

const KEY = 'mahjong.deviceId';

/**
 * Anonymous per-install identity (PRD Phase 1); becomes the guest account in Phase 3. It is the
 * guest's only credential, so it comes from the platform's secure random source, not Math.random.
 */
export class GuestStorageError extends Error {}

let pending: Promise<string> | undefined;

export function getDeviceId(): Promise<string> {
  return pending ??= readOrCreate().finally(() => { pending = undefined; });
}

async function readOrCreate(): Promise<string> {
  try {
    const existing = await AsyncStorage.getItem(KEY);
    if (existing !== null) {
      if (!existing) throw new GuestStorageError();
      return existing;
    }
    const id = `d_${randomUUID().replace(/-/g, '')}`;
    await AsyncStorage.setItem(KEY, id);
    if (await AsyncStorage.getItem(KEY) === id) return id;
  } catch {
    // Never replace an unreadable guest identity with a fresh wallet.
  }
  throw new GuestStorageError();
}
