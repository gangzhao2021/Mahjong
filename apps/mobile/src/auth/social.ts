/**
 * Platform sign-in SDKs. Each returns the credential the server verifies,
 * or null if the player cancelled. Native-only SDKs are loaded lazily so the
 * app still runs in Expo Go and on web, where they report "unavailable".
 */
import * as AppleAuthentication from 'expo-apple-authentication';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { useEffect, useState } from 'react';
import type { LoginMethod } from '@mahjong/protocol';
import { authorize, AuthorizationError, SignInUnavailable, wechatRequest } from './authorization';
import { Platform } from 'react-native';
import { GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from '../config';

const wxId = process.env.EXPO_PUBLIC_REGION === 'china' && process.env.EXPO_PUBLIC_WECHAT_APP_ID;
const wxLink = process.env.EXPO_PUBLIC_WECHAT_UNIVERSAL_LINK;

export function useLoginMethods(methods: LoginMethod[]) {
  const [apple, setApple] = useState(false);
  useEffect(() => { void appleAvailable().then(setApple); }, []);
  return methods.filter((method) => {
    if (method === 'apple') return apple;
    if (method === 'guest' || method === 'phone') return true;
    if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient || Platform.OS === 'web') return false;
    if (method === 'google') return !!GOOGLE_WEB_CLIENT_ID && (Platform.OS !== 'ios' ||
      !!(GOOGLE_IOS_CLIENT_ID && process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME));
    if (method === 'wechat') return !!wxId && !!wxLink;
    return true;
  });
}

export async function appleAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

export async function signInWithApple(): Promise<{ identityToken: string; authorizationCode: string | null } | null> {
  try {
    const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    if (!credential.identityToken) throw new AuthorizationError('failed');
    return { identityToken: credential.identityToken, authorizationCode: credential.authorizationCode };
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'ERR_REQUEST_CANCELED') return null;
    throw e;
  }
}

export async function signInWithGoogle(): Promise<{ idToken: string } | null> {
  if (Platform.OS === 'web' || !GOOGLE_WEB_CLIENT_ID) throw new SignInUnavailable();
  let google: typeof import('@react-native-google-signin/google-signin');
  try {
    google = await import('@react-native-google-signin/google-signin');
  } catch {
    // Native module missing (Expo Go): needs a development build.
    throw new SignInUnavailable();
  }
  const { GoogleSignin, isSuccessResponse, isCancelledResponse, isErrorWithCode, statusCodes } = google;
  try {
    GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID, iosClientId: GOOGLE_IOS_CLIENT_ID });
    if (!await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true })) throw new SignInUnavailable();
    const response = await GoogleSignin.signIn();
    if (isCancelledResponse(response)) return null;
    if (!isSuccessResponse(response) || !response.data.idToken) throw new AuthorizationError('failed');
    return { idToken: response.data.idToken };
  } catch (e) {
    if (isErrorWithCode(e) && e.code === statusCodes.SIGN_IN_CANCELLED) return null;
    if (isErrorWithCode(e) && e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new SignInUnavailable();
    throw e;
  }
}

async function signInWithWechat(signal: AbortSignal): Promise<{ code: string } | null> {
  if (!wxId || !wxLink || Platform.OS === 'web') throw new SignInUnavailable();
  const { default: sdk } = await import('expo-wechat').catch(() => { throw new SignInUnavailable(); });
  if (!sdk.isRegistered && !await sdk.registerApp(wxId, wxLink)) throw new SignInUnavailable();
  if (!await sdk.isWXAppInstalled()) throw new AuthorizationError('wechatMissing');
  return wechatRequest(sdk, randomUUID().replace(/-/g, ''), signal);
}

export async function credentialsFor(method: Exclude<LoginMethod, 'guest' | 'phone'>, signal: AbortSignal) {
  try {
    return await authorize<Record<string, unknown> | null>((active) => {
      if (method === 'apple') return signInWithApple();
      if (method === 'google') return signInWithGoogle();
      return signInWithWechat(active);
    }, signal);
  } catch (e) {
    if (e instanceof AuthorizationError || e instanceof SignInUnavailable) throw e;
    throw new AuthorizationError('failed');
  }
}
