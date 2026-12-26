/** Session token storage: the OS keychain / keystore on devices, localStorage on web. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const KEY = 'mahjong.session';
const native = Platform.OS === 'ios' || Platform.OS === 'android';

let writes = Promise.resolve();

export async function loadToken(): Promise<string | null> {
  await writes;
  return readToken();
}

async function readToken(): Promise<string | null> {
  return native ? SecureStore.getItemAsync(KEY) : AsyncStorage.getItem(KEY);
}

// A delayed logout must not erase a subsequent sign-in or another tab's token.
export function saveToken(token: string | null, expected?: string): Promise<void> {
  const write = writes.then(async () => {
    if (expected && await readToken() !== expected) return;
    await persist(token);
  });
  writes = write.catch(() => undefined);
  return write;
}

async function persist(token: string | null): Promise<void> {
  if (native) {
    if (token) await SecureStore.setItemAsync(KEY, token);
    else await SecureStore.deleteItemAsync(KEY);
  } else if (token) {
    await AsyncStorage.setItem(KEY, token);
  } else {
    await AsyncStorage.removeItem(KEY);
  }
}
