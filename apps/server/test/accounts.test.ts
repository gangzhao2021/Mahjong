import { createHash } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from 'jose';
import { describe, expect, it } from 'vitest';
import { exchangeWechatCode, LoginError, verifyAppleIdToken, type SmsSender } from '../src/accounts/providers';
import { SessionTokens } from '../src/accounts/tokens';
import { api, FAKE_VERIFIERS, guestLogin, startServer } from './helpers';

class CapturingSms implements SmsSender {
  readonly sent: { phone: string; code: string }[] = [];
  async send(phone: string, code: string) {
    this.sent.push({ phone, code });
  }
}

describe('guest accounts', () => {
  it('creates an account with starting coins on first login, and finds it again', async () => {
    const server = await startServer();
    const first = await api(server, 'POST', '/auth/guest', { deviceId: 'device-aaaa-1' });
    expect(first.status).toBe(200);
    expect(first.body.account).toMatchObject({ balance: 20000, providers: ['guest'], isGuest: true });

    const again = await api(server, 'POST', '/auth/guest', { deviceId: 'device-aaaa-1' });
    expect(again.body.account.playerId).toBe(first.body.account.playerId);

    const me = await api(server, 'GET', '/account', undefined, first.body.token);
    expect(me.body.account.playerId).toBe(first.body.account.playerId);
    expect((await api(server, 'GET', '/account', undefined, 'forged.token')).status).toBe(401);

    const ledger = await api(server, 'GET', '/ledger', undefined, first.body.token);
    expect(ledger.body.entries).toMatchObject([{ type: 'startingCoins', amount: 20000, balanceAfter: 20000 }]);
  });

  it('rejects login methods not offered in the region', async () => {
    const global = await startServer();
    expect((await api(global, 'POST', '/auth/phone', { phone: '13800138000', code: '1' })).body).toEqual({ error: 'methodUnavailable' });
    const china = await startServer(undefined, { region: 'china' });
    expect((await api(china, 'POST', '/auth/google', { idToken: 'x' })).body).toEqual({ error: 'methodUnavailable' });
  });
});

describe('linking a guest to Apple / Google (PRD §19)', () => {
  it('upgrades the guest in place, keeping id and coins', async () => {
    const server = await startServer();
    const token = await guestLogin(server, 'device-link-1');
    const linked = await api(server, 'POST', '/account/link/apple', { identityToken: 'alice' }, token);
    expect(linked.status).toBe(200);
    expect(linked.body.account).toMatchObject({ providers: ['guest', 'apple'], isGuest: false, balance: 20000 });

    // Signing in with Apple on a new device lands in the same account.
    const apple = await api(server, 'POST', '/auth/apple', { identityToken: 'alice' });
    expect(apple.body.account.playerId).toBe(linked.body.account.playerId);

    // The device id alone no longer opens the upgraded account, and no second account is made from it.
    const guestAgain = await api(server, 'POST', '/auth/guest', { deviceId: 'device-link-1' });
    expect(guestAgain.status).toBe(400);
    expect(guestAgain.body).toEqual({ error: 'guestLinked' });
    // The session already on the device keeps working.
    expect((await api(server, 'GET', '/account', undefined, token)).body.account.playerId).toBe(linked.body.account.playerId);
  });

  it('refuses to link an identity that already belongs to another account', async () => {
    const server = await startServer();
    await api(server, 'POST', '/auth/google', { idToken: 'bob' }); // bob's own account
    const guest = await guestLogin(server, 'device-link-2');
    const res = await api(server, 'POST', '/account/link/google', { idToken: 'bob' }, guest);
    expect(res).toEqual({ status: 409, body: { error: 'identityInUse' } });
  });
});

describe('phone login (China build)', () => {
  it('keeps an in-flight legacy challenge usable and writes only keyed identifiers on resend', async () => {
    const sms = new CapturingSms();
    let time = Date.now();
    const server = await startServer(undefined, { region: 'china', sms, now: () => new Date(time) });
    const { db } = server.services;
    const phone = '13800138004';
    const legacy = (code: string) => createHash('sha256').update(`${phone}:${code}`).digest('hex');
    await db.query('INSERT INTO sms_codes (phone, code_hash, expires_at, sent_at) VALUES ($1,$2,$3,$4)',
      [phone, legacy('000001'), new Date(time + 300000), new Date(time)]);
    const send = () => api(server, 'POST', '/auth/sms/send', { phone });
    const login = (code: string) => api(server, 'POST', '/auth/phone', { phone: '+86' + phone, code });
    expect((await send()).status).toBe(429);
    const first = await login('000001');
    expect(first.status).toBe(200);
    expect((await login('000001')).status).toBe(400);
    time += 60000;
    expect((await send()).status).toBe(200);
    const rows = await db.query<{ phone: string; code_hash: string }>('SELECT phone, code_hash FROM sms_codes');
    expect(rows).toHaveLength(1);
    expect(rows[0].phone).toMatch(/^[a-f0-9]{64}$/);
    expect(rows[0].code_hash).not.toEqual(legacy(sms.sent[0].code));
    expect((await login(sms.sent[0].code)).body.account.playerId).toBe(first.body.account.playerId);
  });

  it('limits sends across numbers without blocking sign-in and reopens after the window', async () => {
    const sms = new CapturingSms();
    let time = Date.now();
    const server = await startServer(undefined, { region: 'china', sms, now: () => new Date(time) });
    const send = (n: number) => api(server, 'POST', '/auth/sms/send', { phone: '13800138' + (100 + n) });
    for (let i = 0; i < 10; i++) expect((await send(i)).status).toBe(200);
    expect(await send(10)).toMatchObject({ status: 429, body: { error: 'rateLimited', retryAfterMs: 600000 } });
    expect(sms.sent).toHaveLength(10);
    expect((await api(server, 'POST', '/auth/phone', sms.sent[0])).status).toBe(200);
    time += 600000;
    expect((await send(10)).status).toBe(200);
  });

  it('limits linking per account before contacting the verifier', async () => {
    const server = await startServer();
    const a = await guestLogin(server, 'link-limit-first');
    const b = await guestLogin(server, 'link-limit-second');
    const link = (token: string) => api(server, 'POST', '/account/link/google', { idToken: token === a ? 'first' : 'second' }, token);
    for (let i = 0; i < 30; i++) expect((await link(a)).status).toBe(200);
    expect((await link(a)).status).toBe(429);
    expect((await link(b)).status).toBe(200);
  });

  it('rolls back failed resends and enforces expiry and attempt limits at the boundary', async () => {
    let time = Date.now();
    const sms = new CapturingSms();
    const server = await startServer(undefined, { region: 'china', sms, now: () => new Date(time) });
    const phone = '13800138001';
    const send = () => api(server, 'POST', '/auth/sms/send', { phone });
    const login = (code: string) => api(server, 'POST', '/auth/phone', { phone, code });
    expect((await send()).body).toMatchObject({ expiresInMs: 300000, retryAfterMs: 60000 });
    time += 59999;
    expect((await send()).body).toEqual({ error: 'rateLimited', retryAfterMs: 1 });
    time++;
    const original = sms.send;
    sms.send = async () => { throw new Error('delivery failed'); };
    expect((await send()).body).toEqual({ error: 'providerError' });
    sms.send = original;
    expect((await login(sms.sent[0].code)).status).toBe(200);
    await send();
    time += 300000;
    expect((await login(sms.sent[1].code)).body.error).toBe('codeExpired');
    await send();
    for (let i = 1; i <= 5; i++) {
      expect((await login('wrong')).body.error).toBe(i === 5 ? 'tooManyAttempts' : 'invalidCode');
    }
    expect((await login(sms.sent[2].code)).body.error).toBe('tooManyAttempts');
  });

  it('allows one send and only one use across concurrent login and binding', async () => {
    const sms = new CapturingSms();
    const server = await startServer(undefined, { region: 'china', sms });
    const token = await guestLogin(server, 'test-phone-guest');
    const phone = '13800138002';
    const send = () => api(server, 'POST', '/auth/sms/send', { phone });
    const sent = await Promise.all([send(), send()]);
    expect(sent.filter((r) => r.status === 200)).toHaveLength(1);
    expect(sms.sent).toHaveLength(1);
    const body = { phone, code: sms.sent[0].code };
    const results = await Promise.all([
      api(server, 'POST', '/account/link/phone', body, token),
      api(server, 'POST', '/auth/phone', body),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.find((r) => r.status !== 200)?.body.error).toBe('invalidCode');
    expect((await send()).body.error).toBe('rateLimited');
    expect(await server.services.db.query("SELECT 1 FROM identities WHERE provider = 'phone'")).toHaveLength(1);
  });

  it('verifies an SMS code once, rate-limits resends and stores only a hash of the number', async () => {
    const sms = new CapturingSms();
    const server = await startServer(undefined, { region: 'china', sms });
    expect((await api(server, 'POST', '/auth/sms/send', { phone: '12345' })).body).toEqual({ error: 'invalidPhone' });
    expect((await api(server, 'POST', '/auth/sms/send', { phone: '+86 138-0013-8000' })).status).toBe(200);
    expect((await api(server, 'POST', '/auth/sms/send', { phone: '13800138000' })).body).toMatchObject({ error: 'rateLimited', retryAfterMs: expect.any(Number) });

    const code = sms.sent[0].code;
    expect((await api(server, 'POST', '/auth/phone', { phone: '13800138000', code: code === '000000' ? '111111' : '000000' })).body).toEqual({ error: 'invalidCode' });
    const ok = await api(server, 'POST', '/auth/phone', { phone: '13800138000', code });
    expect(ok.status).toBe(200);
    expect(ok.body.account).toMatchObject({ providers: ['phone'], realName: { required: true, verified: false } });
    // Single use.
    expect((await api(server, 'POST', '/auth/phone', { phone: '13800138000', code })).body).toEqual({ error: 'invalidCode' });

    const ids = await server.services.db.query<{ subject: string }>("SELECT subject FROM identities WHERE provider = 'phone'");
    expect(ids[0].subject).not.toContain('13800138000');
  });
});

it('keeps WeChat and phone bindings intact across retries and conflicts', async () => {
  const sms = new CapturingSms();
  let now = Date.now();
  const server = await startServer(undefined, { region: 'china', sms, now: () => new Date(now) });
  const first = await guestLogin(server, 'phone-first-guest');
  const second = await guestLogin(server, 'phone-second-guest');
  const link = async (token: string, method: 'phone' | 'wechat') => {
    if (method === 'wechat') return api(server, 'POST', '/account/link/wechat', { code: 'same-user' }, token);
    const phone = '13800138003';
    now += 60000;
    expect((await api(server, 'POST', '/auth/sms/send', { phone })).status).toBe(200);
    return api(server, 'POST', '/account/link/phone', { phone, code: sms.sent.at(-1)!.code }, token);
  };
  const get = async (token: string) => (await api(server, 'GET', '/account', undefined, token)).body.account;
  const original = await get(first);
  const untouched = await get(second);
  for (const method of ['phone', 'wechat'] as const) {
    expect((await link(first, method)).status).toBe(200);
    expect((await link(first, method)).status).toBe(200);
    expect(await link(second, method)).toMatchObject({ status: 409, body: { error: 'identityInUse' } });
  }
  expect(await get(first)).toMatchObject({ playerId: original.playerId, balance: original.balance, providers: ['guest', 'phone', 'wechat'] });
  expect(await get(second)).toEqual(untouched);
  expect((await api(server, 'GET', '/ledger', undefined, first)).body.entries).toHaveLength(1);
});

describe('WeChat identity continuity', () => {
  const start = () => startServer(undefined, {
    region: 'china',
    verifiers: {
      ...FAKE_VERIFIERS,
      wechat: async (code) => {
        const [openId, unionId] = String(code).split('/');
        return { openId, subject: unionId ?? openId };
      },
    },
  });

  it('learns a verified pair on an existing guest binding and keeps one player and wallet', async () => {
    const server = await start();
    const token = await guestLogin(server, 'legacy-wechat-guest');
    const link = (code: string) => api(server, 'POST', '/account/link/wechat', { code }, token);
    const original = (await link('open')).body.account;
    // This is how an openid-only record looked before the migration.
    await server.services.db.query("UPDATE identities SET wechat_openid = NULL WHERE provider = 'wechat'");
    expect((await link('open/union')).body.account).toEqual(original);
    for (const code of ['open', 'open/union']) {
      const response = await api(server, 'POST', '/auth/wechat', { code, openId: 'ignored', unionId: 'ignored' });
      expect(response.body.account).toEqual(original);
    }
    const second = await guestLogin(server, 'another-wechat-guest');
    expect(await api(server, 'POST', '/account/link/wechat', { code: 'open' }, second)).toMatchObject({
      status: 409, body: { error: 'identityInUse' },
    });
    expect((await api(server, 'GET', '/ledger', undefined, token)).body.entries).toHaveLength(1);
    expect(await server.services.db.query("SELECT subject, wechat_openid FROM identities WHERE provider = 'wechat'"))
      .toEqual([{ subject: 'union', wechat_openid: 'open' }]);
  });

  it('serializes first use with and without unionid and never replaces an established pair', async () => {
    const server = await start();
    const login = (code: string) => api(server, 'POST', '/auth/wechat', { code });
    const [a, b] = await Promise.all([login('open/union'), login('open')]);
    expect(a.status).toBe(200);
    expect(b.body.account).toEqual(a.body.account);
    for (const code of ['open/another-union', 'another-open/union']) {
      expect(await login(code)).toMatchObject({ status: 409, body: { error: 'identityInUse' } });
    }
    expect((await login('open')).body.account).toEqual(a.body.account);
    expect(await server.services.db.query('SELECT player_id FROM wallets')).toEqual([{ player_id: a.body.account.playerId }]);
  });

  it('rejects an ambiguous legacy pair without moving either identity or creating another wallet', async () => {
    const server = await start();
    const login = (code: string) => api(server, 'POST', '/auth/wechat', { code });
    const a = await login('open');
    const b = await login('other/union');
    const db = server.services.db;
    await db.query("UPDATE identities SET wechat_openid = NULL WHERE provider = 'wechat'");
    const read = () => db.query("SELECT * FROM identities WHERE provider = 'wechat' ORDER BY subject");
    const before = await read();
    expect(await login('open/union')).toMatchObject({ status: 409, body: { error: 'identityInUse' } });
    expect((await api(server, 'POST', '/account/link/wechat', { code: 'open/union' }, a.body.token)).status).toBe(409);
    expect(await read()).toEqual(before);
    expect(await db.query('SELECT player_id FROM wallets')).toHaveLength(2);
    expect((await login('other/union')).body.account).toEqual(b.body.account);
    expect((await login('other')).body.account).toEqual(b.body.account);
  });
});

describe('profile', () => {
  it('validates and moderates nicknames and avatars', async () => {
    const server = await startServer();
    const token = await guestLogin(server, 'device-profile');
    expect((await api(server, 'PATCH', '/account', { nickname: '雀神阿明', avatar: '🐼', banterLevel: 'mild' }, token)).body.account).toMatchObject({
      nickname: '雀神阿明',
      avatar: '🐼',
      banterLevel: 'mild',
    });
    expect((await api(server, 'PATCH', '/account', { nickname: '傻逼' }, token)).body).toEqual({ error: 'nicknameRejected' });
    expect((await api(server, 'PATCH', '/account', { nickname: 'x' }, token)).body).toEqual({ error: 'invalidNickname' });
    expect((await api(server, 'PATCH', '/account', { avatar: '<img>' }, token)).body).toEqual({ error: 'invalidAvatar' });
  });
});

describe('account deletion (PRD §19)', () => {
  it('removes the account, invalidates sessions and anonymizes the ledger', async () => {
    const server = await startServer();
    const token = await guestLogin(server, 'device-delete');
    const { body } = await api(server, 'GET', '/account', undefined, token);
    expect((await api(server, 'DELETE', '/account', undefined, token)).status).toBe(204);
    expect((await api(server, 'GET', '/account', undefined, token)).status).toBe(401);

    const db = server.services.db;
    expect(await db.query('SELECT 1 FROM players WHERE id = $1', [body.account.playerId])).toEqual([]);
    expect(await db.query('SELECT 1 FROM ledger WHERE player_id = $1', [body.account.playerId])).toEqual([]);
    expect((await db.query<{ player_id: string }>("SELECT player_id FROM ledger WHERE player_id LIKE 'deleted:%'")).length).toBe(1);

    // The same device starts over with a brand-new account.
    const fresh = await api(server, 'POST', '/auth/guest', { deviceId: 'device-delete' });
    expect(fresh.body.account.playerId).not.toBe(body.account.playerId);
  });
});

describe('suspension (PRD §31)', () => {
  it('blocks login until the suspension ends', async () => {
    let now = new Date('2026-10-07T10:00:00Z');
    const server = await startServer(undefined, { now: () => now });
    const token = await guestLogin(server, 'device-suspend');
    await server.services.db.query("UPDATE players SET status = 'suspended', suspended_until = $1", [new Date('2026-10-08T10:00:00Z')]);
    expect((await api(server, 'POST', '/auth/guest', { deviceId: 'device-suspend' })).body).toMatchObject({ error: 'suspended' });
    expect((await api(server, 'GET', '/account', undefined, token)).status).toBe(401);
    now = new Date('2026-10-09T00:00:00Z');
    expect((await api(server, 'POST', '/auth/guest', { deviceId: 'device-suspend' })).status).toBe(200);
  });
});

describe('identity token verification', () => {
  it('accepts a valid Apple ID token and rejects wrong audience or expiry', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] });
    const token = (aud: string, exp: string) =>
      new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer('https://appleid.apple.com').setAudience(aud).setSubject('001.abc').setIssuedAt().setExpirationTime(exp).sign(privateKey);

    expect(await verifyAppleIdToken(await token('com.example.mahjong', '5m'), ['com.example.mahjong'], jwks)).toEqual({ subject: '001.abc' });
    await expect(verifyAppleIdToken(await token('com.evil.app', '5m'), ['com.example.mahjong'], jwks)).rejects.toBeInstanceOf(LoginError);
    await expect(verifyAppleIdToken(await token('com.example.mahjong', '-1m'), ['com.example.mahjong'], jwks)).rejects.toBeInstanceOf(LoginError);
    await expect(verifyAppleIdToken('x', [], jwks)).rejects.toMatchObject({ code: 'notConfigured' });
  });

  it('exchanges a WeChat code, preferring the unionid', async () => {
    const reply = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
    const config = { appId: 'wx1', secret: 's' };
    expect(await exchangeWechatCode('c', config, reply({ openid: 'o1', unionid: 'u1' }))).toEqual({ subject: 'u1', openId: 'o1' });
    await expect(exchangeWechatCode('c', config, reply({ errcode: -1 }))).rejects.toMatchObject({ code: 'providerError' });
    await expect(exchangeWechatCode('c', config, reply({ errcode: 40163 }))).rejects.toMatchObject({ code: 'invalidCode' });
    expect(await exchangeWechatCode('c', config, reply({ openid: 'o1' }))).toEqual({ subject: 'o1', openId: 'o1' });
    await expect(exchangeWechatCode('c', config, reply({ errcode: 40029, errmsg: 'invalid code' }))).rejects.toMatchObject({ code: 'invalidCode' });
  });

  it('session tokens cannot be forged or replayed after expiry', () => {
    let now = 0;
    const tokens = new SessionTokens('x'.repeat(32), () => now);
    const t = tokens.sign('p_1', 0);
    expect(tokens.verify(t)).toMatchObject({ playerId: 'p_1', version: 0 });
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ p: 'p_2', v: 0, t: 0 })).toString('base64url');
    expect(tokens.verify(`${forged}.${sig}`)).toBeNull();
    expect(tokens.verify(`${body}.${sig}x`)).toBeNull();
    now = 91 * 24 * 3_600_000;
    expect(tokens.verify(t)).toBeNull();
  });
});

describe('sign-in rate limit', () => {
  it('stops one address from creating accounts in bulk', async () => {
    const server = await startServer();
    for (let i = 0; i < 30; i++) expect((await api(server, 'POST', '/auth/guest', { deviceId: `bulk-device-${i}` })).status).toBe(200);
    const blocked = await api(server, 'POST', '/auth/guest', { deviceId: 'bulk-device-30' });
    expect(blocked).toMatchObject({ status: 429, body: { error: 'rateLimited' } });
  });
});
