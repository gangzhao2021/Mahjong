// Shared by Expo config and the offline preflight. Only report field names.
function authBuild(env, baseId) {
  const china = env.EXPO_PUBLIC_REGION === 'china';
  const appId = (china && env.CHINA_APP_ID) || env.APP_ID || (china ? baseId + '.cn' : baseId);
  const wx = china && env.EXPO_PUBLIC_WECHAT_APP_ID;
  const link = china && env.EXPO_PUBLIC_WECHAT_UNIVERSAL_LINK;
  const iosUrlScheme = !china && env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME;
  const iosId = !china && env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  const errors = [];
  if (env.EXPO_PUBLIC_REGION && !['china', 'global'].includes(env.EXPO_PUBLIC_REGION)) errors.push('Invalid EXPO_PUBLIC_REGION');
  if (wx || link) {
    if (!wx || !/^wx[a-zA-Z0-9]+$/.test(wx)) errors.push('Invalid EXPO_PUBLIC_WECHAT_APP_ID');
    const url = link && URL.canParse(link) && new URL(link);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !link.endsWith('/')) {
      errors.push('Invalid EXPO_PUBLIC_WECHAT_UNIVERSAL_LINK');
    }
  }
  if (iosId && iosUrlScheme !== iosId.split('.').reverse().join('.')) {
    errors.push('EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME must match EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID');
  }
  const serverKey = china ? 'EXPO_PUBLIC_CHINA_SERVER_URL' : 'EXPO_PUBLIC_SERVER_URL';
  const server = env[serverKey];
  const releaseErrors = [];
  const url = server && URL.canParse(server) && new URL(server);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      /(^|\.)(localhost|example\.(com|cn|org|net))$/.test(url.hostname)) {
    releaseErrors.push('Configure a real HTTPS endpoint in ' + serverKey);
  }
  if (!appId || /^com\.example\./.test(appId)) releaseErrors.push('Set a registered ' + (china ? 'CHINA_APP_ID' : 'APP_ID'));
  if (china && env.APP_ID && appId === env.APP_ID) {
    const target = env.EAS_BUILD_PROFILE ? errors : releaseErrors;
    target.push('Set CHINA_APP_ID separately from APP_ID');
  }
  if (['production', 'production-china', 'preview', 'preview-china'].includes(env.EAS_BUILD_PROFILE)) {
    errors.push(...releaseErrors);
  }
  return { china, appId, wx, link, iosUrlScheme, server, errors, releaseErrors };
}

module.exports = { authBuild };
