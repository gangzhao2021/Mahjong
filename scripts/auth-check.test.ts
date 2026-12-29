import { expect, it, vi } from 'vitest';
import { checkAuth, checkEndpoint } from './auth-check.mjs';
import { releaseIssues } from './release-check.mjs';
import withAuth from '../apps/mobile/auth-autolinking.js';
import profiles from '../apps/mobile/eas.json';

const mobile = {
  APP_ID: 'org.test.game', CHINA_APP_ID: 'org.test.game.cn',
  EXPO_PUBLIC_SERVER_URL: 'https://api.test', EXPO_PUBLIC_CHINA_SERVER_URL: 'https://cn.test',
  EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: '123-ios.apps.googleusercontent.com',
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: '123-web.apps.googleusercontent.com',
  EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME: 'com.googleusercontent.apps.123-ios',
  EXPO_PUBLIC_WECHAT_APP_ID: 'wx0123456789abcdef', EXPO_PUBLIC_WECHAT_UNIVERSAL_LINK: 'https://cn.test/wx/',
};
const server = {
  SESSION_SECRET: 's'.repeat(32), ID_HASH_SECRET: 'h'.repeat(32), APPLE_TEAM_ID: 'team', APPLE_KEY_ID: 'key',
  APPLE_PRIVATE_KEY: 'private', APPLE_CLIENT_IDS: mobile.APP_ID, GOOGLE_CLIENT_IDS: mobile.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
};
const chinaServer = {
  ...server, REGION: 'china', APPLE_CLIENT_IDS: mobile.CHINA_APP_ID,
  WECHAT_APP_ID: mobile.EXPO_PUBLIC_WECHAT_APP_ID, WECHAT_APP_SECRET: 'secret',
  ALIYUN_ACCESS_KEY_ID: 'key', ALIYUN_ACCESS_KEY_SECRET: 'secret', ALIYUN_SMS_SIGN_NAME: 'sign', ALIYUN_SMS_TEMPLATE_CODE: 'template',
};

it('selects the correct app, endpoint and native login providers from a shared EAS environment', () => {
  for (const name of ['development', 'preview', 'production'] as const) {
    for (const china of [false, true]) {
      const profile = china ? profiles.build[`${name}-china`] : profiles.build[name];
      const result = checkAuth({ ...mobile, ...profile.env }, china ? chinaServer : server);
      expect(result.errors).toEqual([]);
      expect(result.config).toMatchObject({
        china, appId: china ? mobile.CHINA_APP_ID : mobile.APP_ID,
        server: china ? mobile.EXPO_PUBLIC_CHINA_SERVER_URL : mobile.EXPO_PUBLIC_SERVER_URL,
        wx: china && mobile.EXPO_PUBLIC_WECHAT_APP_ID,
        iosUrlScheme: !china && mobile.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME,
      });
    }
  }
});

it.each([
  [false, false, ['expo-wechat']],
  [true, true, ['@react-native-google-signin/google-signin']],
  [true, false, ['@react-native-google-signin/google-signin', 'expo-wechat']],
] as const)('sets both Expo exclusion lists even after a region change (%s, %s)', async (china, wechat, exclude) => {
  const { mods } = withAuth({}, { china, wechat });
  for (const [mod, contents, call] of [
    [mods.ios.podfile, "  use_expo_modules!(exclude: ['expo-wechat'])", 'use_expo_modules!(exclude: ' + JSON.stringify(exclude) + ')'],
    [mods.android.settingsGradle, 'expoAutolinking.exclude = []\nexpoAutolinking.useExpoModules()', 'expoAutolinking.exclude = ' + JSON.stringify(exclude)],
  ]) {
    let config = { modResults: { contents }, modRequest: {} };
    config = await mod(config);
    const once = config.modResults.contents;
    expect(once).toContain(call);
    expect((await mod(config)).modResults.contents).toBe(once);
  }
});

it('rejects wrong audiences, wrong callbacks, incomplete SMS and shared app IDs without echoing inputs', () => {
  const global = checkAuth({ ...mobile, EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME: 'wrong' },
    { ...server, GOOGLE_CLIENT_IDS: 'wrong', APPLE_CLIENT_IDS: 'wrong' });
  expect(global.errors).toHaveLength(3);
  const china = checkAuth({ ...mobile, EXPO_PUBLIC_REGION: 'china', CHINA_APP_ID: mobile.APP_ID,
    EXPO_PUBLIC_WECHAT_UNIVERSAL_LINK: 'https://cn.test/?secret=wrong/', EXPO_PUBLIC_CHINA_SERVER_URL: 'https://api.example.cn' },
    { ...chinaServer, REGION: 'global', WECHAT_APP_ID: 'wrong', ALIYUN_SMS_TEMPLATE_CODE: '' });
  const report = china.errors.join(' ');
  for (const key of ['REGION', 'CHINA_APP_ID', 'EXPO_PUBLIC_CHINA_SERVER_URL', 'WECHAT_APP_ID', 'UNIVERSAL_LINK', 'ALIYUN_SMS_TEMPLATE_CODE']) {
    expect(report).toContain(key);
  }
  expect(report).not.toMatch(/wrong|private|secret/);
});

it('catches unusable server secrets before session or phone recovery tests', () => {
  const { errors } = checkAuth(mobile, { ...server, SESSION_SECRET: 'short', ID_HASH_SECRET: '' });
  expect(errors).toEqual(['SESSION_SECRET must be at least 32 characters', 'ID_HASH_SECRET must be at least 32 characters']);
});

it('blocks placeholder endpoints on EAS release builds but allows unconfigured local development', () => {
  expect(checkAuth({}, {}).config.errors).toEqual([]);
  expect(checkAuth({ EAS_BUILD_PROFILE: 'production' }, {}).config.errors).toHaveLength(2);
});

it('probes only the public configuration and flags a missing provider or a mismatched server', async () => {
  const { config } = checkAuth(mobile, server);
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ region: 'global', loginMethods: ['guest', 'google', 'apple'] }))
    .mockResolvedValueOnce(Response.json({ region: 'global', loginMethods: ['guest'] }))
    .mockResolvedValueOnce(Response.json({ region: 'china' }))
    .mockRejectedValueOnce(new Error('sensitive provider error'));
  expect(await checkEndpoint(config, request)).toEqual([]);
  expect(request).toHaveBeenCalledWith('https://api.test/config', { redirect: 'error', signal: expect.any(AbortSignal) });
  expect(await checkEndpoint(config, request)).toEqual(['Unexpected /config loginMethods']);
  expect(await checkEndpoint(config, request)).toEqual(['Unexpected /config region']);
  expect(await checkEndpoint(config, request)).toEqual(['GET /config unavailable or invalid']);
});

const release = {
  mobile, server: { ...server, POSTGRES_PASSWORD: 'test', ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD_HASH: 'scrypt$32768$8$1$salt$hash', ADMIN_TOTP_SECRET: 'otp', ADMIN_IP_ALLOWLIST: '127.0.0.1', LLM_PROVIDER: 'none' },
  submit: { ios: { ascAppId: '1234' } }, legal: 'Reviewed document', holidays: [], now: new Date('2026-12-15'),
};

it('checks production placeholders and accidental public secrets without printing values', () => {
  expect(releaseIssues(release)).toEqual([]);
  const errors = releaseIssues({ ...release, submit: undefined, legal: '[DRAFT]',
    server: { ...release.server, POSTGRES_PASSWORD: 'change-me', ADMIN_IP_ALLOWLIST: '', ID_HASH_SECRET: server.SESSION_SECRET },
    mobile: { ...mobile, EXPO_PUBLIC_WECHAT_APP_SECRET: 'private-value' } }).join(' ');
  for (const key of ['ascAppId', 'Legal', 'POSTGRES_PASSWORD', 'ADMIN_IP_ALLOWLIST', 'ID_HASH_SECRET', 'EXPO_PUBLIC_']) {
    expect(errors).toContain(key);
  }
  expect(errors).not.toContain('private-value');
});

it('checks China vendors, filings and the next calendar year in November and December', () => {
  const china = { ...release, server: { ...release.server, ...chinaServer },
    mobile: { ...mobile, EXPO_PUBLIC_REGION: 'china' }, holidays: ['2026-01-01'] };
  const errors = releaseIssues(china).join(' ');
  for (const key of ['NPPA_APP_ID', 'EXPO_PUBLIC_ICP', 'EXPO_PUBLIC_APP_FILING', 'MODERATION_PROVIDER', '2027']) {
    expect(errors).toContain(key);
  }
  expect(releaseIssues({ ...china, now: new Date('2026-10-31T15:59:59Z') }).join(' ')).not.toContain('2027');
  expect(releaseIssues({ ...china, holidays: [...china.holidays, '2027-01-01'],
    mobile: { ...china.mobile, EXPO_PUBLIC_ICP: 'icp', EXPO_PUBLIC_APP_FILING: 'app', EXPO_PUBLIC_AGE_RATING: '16+' },
    server: { ...china.server, NPPA_APP_ID: 'id', NPPA_BIZ_ID: 'biz', NPPA_SECRET_KEY: 'key', MODERATION_PROVIDER: 'aliyun' },
  })).toEqual([]);
});
