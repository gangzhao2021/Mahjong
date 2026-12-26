import type { ConfigContext, ExpoConfig } from 'expo/config';
import { authBuild } from './auth-build';

/**
 * Extends app.json with settings that depend on the environment.
 * Google Sign-In's native plugin needs the iOS URL scheme from the Google
 * Cloud console, so it is only added when EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME is set.
 * The China build is a separate app (PRD §41.1): its own bundle ID, and no Google services.
 * APP_ID and CHINA_APP_ID override the corresponding bundle ID and package.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const plugins = [...(config.plugins ?? [])];
  const { china, wx, link, appId, iosUrlScheme, errors } = authBuild(process.env, config.ios?.bundleIdentifier);
  if (errors.length) throw new Error(errors.join('\n'));
  let ios = config.ios;
  let scheme = config.scheme;
  if (wx && link) {
    const url = new URL(link);
    scheme = [...(Array.isArray(scheme) ? scheme : scheme ? [scheme] : []), wx];
    ios = { ...ios, associatedDomains: [...(ios?.associatedDomains ?? []), 'applinks:' + url.hostname] };
    plugins.push(['expo-wechat', { enablePay: false }]);
  }
  plugins.push(['./auth-autolinking.js', { china, wechat: Boolean(wx && link) }]);
  if (iosUrlScheme) plugins.push(['@react-native-google-signin/google-signin', { iosUrlScheme }]);
  return {
    ...config,
    name: config.name ?? '麻将',
    slug: config.slug ?? 'mahjong-game',
    plugins,
    scheme,
    ios: { ...ios, bundleIdentifier: appId },
    android: { ...config.android, package: appId },
  };
};
