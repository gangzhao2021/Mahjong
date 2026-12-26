import { expect, it, vi } from 'vitest';
import { credentialsFor } from './social';

const native = vi.hoisted(() => ({ apple: vi.fn(), google: vi.fn() }));
vi.mock('expo-constants', () => ({ default: {}, ExecutionEnvironment: { StoreClient: 'storeClient' } }));
vi.mock('expo-crypto', () => ({ randomUUID: vi.fn() }));
vi.mock('expo-apple-authentication', () => ({ signInAsync: native.apple }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../config', () => ({ GOOGLE_WEB_CLIENT_ID: 'web', GOOGLE_IOS_CLIENT_ID: 'ios' }));
vi.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { configure: vi.fn(), hasPlayServices: async () => true, signIn: native.google },
  isSuccessResponse: (r: { type: string }) => r.type === 'success',
  isCancelledResponse: (r: { type: string }) => r.type === 'cancelled',
  isErrorWithCode: (e: { code?: string }) => !!e.code,
  statusCodes: { SIGN_IN_CANCELLED: 'cancelled' },
}));

it('handles cancellation separately from missing tokens and allows a fresh attempt', async () => {
  const signal = new AbortController().signal;
  native.apple.mockRejectedValueOnce({ code: 'ERR_REQUEST_CANCELED' }).mockResolvedValueOnce({}).mockResolvedValueOnce({ identityToken: 'apple' });
  native.google.mockResolvedValueOnce({ type: 'cancelled' }).mockResolvedValueOnce({ type: 'success', data: {} })
    .mockResolvedValueOnce({ type: 'success', data: { idToken: 'google' } });
  for (const method of ['apple', 'google'] as const) {
    expect(await credentialsFor(method, signal)).toBeNull();
    await expect(credentialsFor(method, signal)).rejects.toMatchObject({ reason: 'failed' });
    expect(await credentialsFor(method, signal)).toMatchObject(method === 'apple' ? { identityToken: method } : { idToken: method });
  }
});
