// Offline checks only. Do not print configuration values or contact vendors.
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { checkAuth, readEnv } from './auth-check.mjs';
import eas from '../apps/mobile/eas.json' with { type: 'json' };
import calendar from '../apps/server/config/china.json' with { type: 'json' };

export function releaseIssues({ mobile, server, legal, submit, holidays, now = new Date() }) {
  const { config, errors } = checkAuth(mobile, server);
  const issues = new Set(errors);
  const requireKeys = (env, keys) => {
    for (const key of keys) if (!env[key]?.trim()) issues.add('Missing ' + key);
  };
  if (server.ID_HASH_SECRET && server.ID_HASH_SECRET === server.SESSION_SECRET) {
    issues.add('Use distinct ID_HASH_SECRET and SESSION_SECRET');
  }
  if (!server.DATABASE_URL && (!server.POSTGRES_PASSWORD?.trim() || server.POSTGRES_PASSWORD === 'change-me')) {
    issues.add('Configure POSTGRES_PASSWORD or DATABASE_URL');
  }
  if (server.DATABASE_URL && !/^postgres(ql)?:\/\//.test(server.DATABASE_URL)) issues.add('Invalid DATABASE_URL');
  if (Object.keys(mobile).some((key) => /^EXPO_PUBLIC_.*(SECRET|PRIVATE_KEY|PASSWORD|DATABASE_URL|API_KEY|ACCESS_TOKEN)$/i.test(key))) {
    issues.add('Remove server credentials from EXPO_PUBLIC_ variables');
  }
  requireKeys(server, ['ADMIN_USERNAME', 'ADMIN_PASSWORD_HASH', 'ADMIN_TOTP_SECRET']);
  if (server.ADMIN_PASSWORD_HASH && !/^scrypt\$\d+\$\d+\$\d+\$[^$]+\$[^$]+$/.test(server.ADMIN_PASSWORD_HASH)) {
    issues.add('Recreate ADMIN_PASSWORD_HASH with admin:setup');
  }
  if (!(server.ADMIN_IP_ALLOWLIST ?? '').split(',').some((ip) => isIP(ip.trim()))) {
    issues.add('Configure ADMIN_IP_ALLOWLIST with explicit addresses');
  }
  if (!/^\d+$/.test(submit?.ios?.ascAppId ?? '')) issues.add('Set the regional iOS ascAppId in eas.json');
  if (/【草案】|\[DRAFT\]|【待补充】|\[TBD\]/.test(legal)) issues.add('Legal drafts or operator placeholders remain');
  const provider = server.LLM_PROVIDER ?? (config.china ? 'openai-compatible' : 'anthropic');
  if (provider === 'openai-compatible') requireKeys(server, ['LLM_API_KEY']);
  else if (provider === 'anthropic' && !config.china) requireKeys(server, ['ANTHROPIC_API_KEY']);
  else if (provider !== 'none') issues.add('Review LLM_PROVIDER for the selected region');
  if (config.china) {
    requireKeys(server, ['NPPA_APP_ID', 'NPPA_BIZ_ID', 'NPPA_SECRET_KEY']);
    requireKeys(mobile, ['EXPO_PUBLIC_ICP', 'EXPO_PUBLIC_APP_FILING', 'EXPO_PUBLIC_AGE_RATING']);
    if (server.MODERATION_PROVIDER !== 'aliyun') issues.add('Configure MODERATION_PROVIDER for production');
    const local = new Date(now.getTime() + calendar.utcOffsetHours * 3600000);
    const year = local.getUTCFullYear();
    for (const y of local.getUTCMonth() >= 10 ? [year, year + 1] : [year]) {
      if (!holidays.some((date) => date.startsWith(y + '-'))) issues.add('Review default holiday dates for ' + y);
    }
  }
  return [...issues];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [region, mode] = process.argv.slice(2);
  if (!['global', 'china'].includes(region) || (mode && mode !== '--compose') || process.argv.length > 4) {
    console.error('Usage: pnpm release:check global|china [--compose]');
    process.exitCode = 2;
  } else {
    const profile = region === 'china' ? 'production-china' : 'production';
    const issues = releaseIssues({
      mobile: { ...readEnv('../apps/mobile/.env'), ...readEnv('../apps/mobile/.env.local'), ...process.env, ...eas.build[profile].env },
      server: { ...readEnv(mode ? '../.env' : '../apps/server/.env'), ...process.env },
      legal: readFileSync(new URL('../apps/server/src/legal.ts', import.meta.url), 'utf8'),
      submit: eas.submit[profile], holidays: calendar.holidays,
    });
    console.log('Offline release checks (' + region + ') - ' + issues.length + ' issue(s)');
    for (const issue of issues) console.error('- ' + issue);
    if (issues.length) process.exitCode = 1;
  }
}
