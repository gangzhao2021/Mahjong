// Offline by default. Never send credentials or include environment values in errors.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import build from '../apps/mobile/auth-build.js';
import app from '../apps/mobile/app.json' with { type: 'json' };

export function readEnv(path) {
  try {
    return parseEnv(readFileSync(new URL(path, import.meta.url), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Cannot read ' + path);
  }
}

export function checkAuth(mobile, server) {
  const config = build.authBuild(mobile, app.expo.ios.bundleIdentifier);
  const { china, appId, wx } = config;
  const errors = new Set([...config.errors, ...config.releaseErrors]);
  const requireKeys = (env, ...keys) => {
    for (const key of keys) if (!env[key]?.trim()) errors.add('Missing ' + key);
  };
  const ids = (key) => (server[key] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if ((server.REGION || 'global') !== (china ? 'china' : 'global')) errors.add('REGION must match EXPO_PUBLIC_REGION');
  // Match the server's production checks before testing account recovery.
  for (const key of ['SESSION_SECRET', 'ID_HASH_SECRET']) {
    if ((server[key]?.trim().length ?? 0) < 32) errors.add(key + ' must be at least 32 characters');
  }
  requireKeys(server, 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY');
  // AppleTokens uses the first audience to exchange and revoke the native code.
  if (ids('APPLE_CLIENT_IDS')[0] !== appId) errors.add('APPLE_CLIENT_IDS must start with the app bundle ID');
  if (china) {
    requireKeys(mobile, 'EXPO_PUBLIC_WECHAT_APP_ID', 'EXPO_PUBLIC_WECHAT_UNIVERSAL_LINK');
    requireKeys(server, 'WECHAT_APP_ID', 'WECHAT_APP_SECRET', 'ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET',
      'ALIYUN_SMS_SIGN_NAME', 'ALIYUN_SMS_TEMPLATE_CODE');
    if (wx && wx !== server.WECHAT_APP_ID) errors.add('WECHAT_APP_ID must match EXPO_PUBLIC_WECHAT_APP_ID');
    if (server.ALLOW_DEV_PROVIDERS === '1') errors.add('Remove ALLOW_DEV_PROVIDERS for production');
  } else {
    requireKeys(mobile, 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', 'EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME');
    if (!ids('GOOGLE_CLIENT_IDS').includes(mobile.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID)) {
      errors.add('GOOGLE_CLIENT_IDS must include EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID');
    }
  }
  return { config, errors: [...errors] };
}

export async function checkEndpoint({ china, server }, request = fetch) {
  const expected = china ? ['guest', 'apple', 'wechat', 'phone'] : ['guest', 'apple', 'google'];
  try {
    const res = await request(server.replace(/\/$/, '') + '/config', {
      redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return ['GET /config failed'];
    const { region, loginMethods } = await res.json();
    if (region !== (china ? 'china' : 'global')) return ['Unexpected /config region'];
    if (!Array.isArray(loginMethods) || expected.some((method) => !loginMethods.includes(method)) ||
        loginMethods.some((method) => !expected.includes(method))) return ['Unexpected /config loginMethods'];
    return [];
  } catch {
    return ['GET /config unavailable or invalid'];
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mobile = { ...readEnv('../apps/mobile/.env'), ...readEnv('../apps/mobile/.env.local'), ...process.env };
  const server = { ...readEnv('../apps/server/.env'), ...process.env };
  const args = process.argv.slice(2);
  const region = args.find((arg) => !arg.startsWith('--'));
  if (args.some((arg) => !['global', 'china', '--online'].includes(arg)) || args.filter((arg) => arg !== '--online').length > 1) {
    console.error('Usage: pnpm auth:check [global|china] [--online]');
    process.exitCode = 2;
  } else {
    if (region) mobile.EXPO_PUBLIC_REGION = region;
    const { config, errors } = checkAuth(mobile, server);
    if (!errors.length && args.includes('--online')) errors.push(...await checkEndpoint(config));
    console.log('Auth preflight (' + (config.china ? 'china' : 'global') + ') ' + (errors.length ? 'failed' : 'passed'));
    for (const error of errors) console.error('- ' + error);
    if (errors.length) process.exitCode = 1;
  }
}
