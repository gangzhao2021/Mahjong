/**
 * Third-party login verification. Every check happens server-side; the
 * client only forwards the token / code it got from the platform SDK.
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import type { Db } from '../db/db';

export class LoginError extends Error {
  constructor(
    /** guestLinked: this device's guest account now has a real sign-in, which it must use instead. */
    readonly code: 'identityInUse' | 'invalidToken' | 'notConfigured' | 'invalidCode' | 'codeExpired' | 'tooManyAttempts' | 'rateLimited' | 'invalidPhone' | 'providerError' | 'guestLinked',
    message?: string,
    readonly retryAfterMs?: number,
  ) {
    super(message ?? code);
  }
}

// ---------------------------------------------------------------------------
// Sign in with Apple / Google: verify the ID token's signature, issuer, audience, expiry.
// ---------------------------------------------------------------------------

const appleJwks = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export async function verifyAppleIdToken(idToken: unknown, clientIds: string[], jwks: JWTVerifyGetKey = appleJwks): Promise<{ subject: string }> {
  if (!clientIds.length) throw new LoginError('notConfigured', 'APPLE_CLIENT_IDS is not set');
  if (typeof idToken !== 'string') throw new LoginError('invalidToken');
  try {
    const { payload } = await jwtVerify(idToken, jwks, { issuer: 'https://appleid.apple.com', audience: clientIds });
    if (!payload.sub) throw new Error('no subject');
    return { subject: payload.sub };
  } catch (error) {
    throw new LoginError('invalidToken', `Apple token rejected: ${(error as Error).message}`);
  }
}

export async function verifyGoogleIdToken(idToken: unknown, clientIds: string[], jwks: JWTVerifyGetKey = googleJwks): Promise<{ subject: string }> {
  if (!clientIds.length) throw new LoginError('notConfigured', 'GOOGLE_CLIENT_IDS is not set');
  if (typeof idToken !== 'string') throw new LoginError('invalidToken');
  try {
    const { payload } = await jwtVerify(idToken, jwks, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: clientIds });
    if (!payload.sub) throw new Error('no subject');
    return { subject: payload.sub };
  } catch (error) {
    throw new LoginError('invalidToken', `Google token rejected: ${(error as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Apple token revocation — required by the App Store when an account is deleted.
// ---------------------------------------------------------------------------

export interface AppleKeys {
  teamId: string;
  keyId: string;
  /** The .p8 private key (PKCS#8 PEM). */
  privateKey: string;
  clientId: string;
}

export class AppleTokens {
  constructor(
    private readonly keys: AppleKeys,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async clientSecret(): Promise<string> {
    const key = await importPKCS8(this.keys.privateKey, 'ES256');
    return new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: this.keys.keyId })
      .setIssuer(this.keys.teamId)
      .setSubject(this.keys.clientId)
      .setAudience('https://appleid.apple.com')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key);
  }

  /** Exchanges the sign-in authorization code for a refresh token (stored for later revocation). */
  async exchange(authorizationCode: string): Promise<string | null> {
    const res = await this.fetchImpl('https://appleid.apple.com/auth/token', {
      signal: AbortSignal.timeout(6000),
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.keys.clientId,
        client_secret: await this.clientSecret(),
        code: authorizationCode,
        grant_type: 'authorization_code',
      }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { refresh_token?: string };
    return body.refresh_token ?? null;
  }

  async revoke(refreshToken: string): Promise<boolean> {
    const res = await this.fetchImpl('https://appleid.apple.com/auth/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.keys.clientId,
        client_secret: await this.clientSecret(),
        token: refreshToken,
        token_type_hint: 'refresh_token',
      }),
    });
    return res.ok;
  }
}

// ---------------------------------------------------------------------------
// WeChat login (China build): exchange the app's OAuth code for openid / unionid.
// ---------------------------------------------------------------------------

export async function exchangeWechatCode(
  code: unknown,
  config: { appId: string; secret: string } | null,
  fetchImpl: typeof fetch = fetch,
): Promise<{ subject: string; openId: string }> {
  if (!config) throw new LoginError('notConfigured', 'WECHAT_APP_ID / WECHAT_APP_SECRET are not set');
  if (typeof code !== 'string' || !code) throw new LoginError('invalidCode');
  const url = new URL('https://api.weixin.qq.com/sns/oauth2/access_token');
  url.search = new URLSearchParams({ appid: config.appId, secret: config.secret, code, grant_type: 'authorization_code' }).toString();
  let body: { openid?: string; unionid?: string; errcode?: number };
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new LoginError('providerError');
    body = await res.json() as typeof body;
  } catch {
    throw new LoginError('providerError');
  }
  if (body?.errcode === 40029 || body?.errcode === 40163) throw new LoginError('invalidCode');
  if (body?.errcode || typeof body?.openid !== 'string' || !body.openid) throw new LoginError('providerError');
  // A later response may omit unionid. Always keep the verified app-scoped identifier too.
  return { subject: typeof body.unionid === 'string' && body.unionid ? body.unionid : body.openid, openId: body.openid };
}

// ---------------------------------------------------------------------------
// Phone + SMS code login (China build).
// ---------------------------------------------------------------------------

export interface SmsSender {
  send(phone: string, code: string): Promise<void>;
}

/** Development sender: prints the code to the server log. Never use in production. */
export class ConsoleSmsSender implements SmsSender {
  async send(phone: string, code: string): Promise<void> {
    console.log(`[dev SMS] code for ${phone.slice(0, 3)}****${phone.slice(-4)}: ${code}`);
  }
}

const CODE_TTL_MS = 5 * 60_000;
const RESEND_MS = 60_000;
const MAX_ATTEMPTS = 5;

export function normalizeChinaMobile(phone: unknown): string {
  const p = typeof phone === 'string' ? phone.replace(/[\s-]/g, '').replace(/^\+?86/, '') : '';
  if (!/^1[3-9]\d{9}$/.test(p)) throw new LoginError('invalidPhone');
  return p;
}

export class SmsCodes {
  constructor(
    private readonly db: Db,
    private readonly sender: SmsSender,
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {}

  private digest(value: string) {
    return createHmac('sha256', this.secret).update(value).digest('hex');
  }

  async send(rawPhone: unknown): Promise<{ retryAfterMs: number; expiresInMs: number }> {
    const phone = normalizeChinaMobile(rawPhone);
    const key = this.digest('sms:phone:' + phone);
    return this.db.tx(async (q) => {
      // Lock even on first use. A provider failure rolls back the replacement code and cooldown.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [phone]);
      // Legacy rows used the normalized phone itself. Honor their cooldown on upgrade.
      const [row] = await q.query<{ sent_at: Date }>(
        'SELECT sent_at FROM sms_codes WHERE phone IN ($1, $2) ORDER BY sent_at DESC LIMIT 1 FOR UPDATE', [key, phone],
      );
      const now = this.now();
      const wait = row ? new Date(row.sent_at).getTime() + RESEND_MS - now : 0;
      if (wait > 0) throw new LoginError('rateLimited', undefined, wait);
      await q.query('DELETE FROM sms_codes WHERE phone = $1', [phone]);
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await q.query(
        `INSERT INTO sms_codes (phone, code_hash, expires_at, attempts, sent_at) VALUES ($1, $2, $3, 0, $4)
         ON CONFLICT (phone) DO UPDATE SET code_hash = $2, expires_at = $3, attempts = 0, sent_at = $4`,
        [key, this.digest(`sms:code:${phone}:${code}`), new Date(now + CODE_TTL_MS), new Date(now)],
      );
      try {
        await this.sender.send(phone, code);
      } catch {
        throw new LoginError('providerError');
      }
      const elapsed = this.now() - now;
      return { retryAfterMs: Math.max(0, RESEND_MS - elapsed), expiresInMs: Math.max(0, CODE_TTL_MS - elapsed) };
    });
  }

  async verify(rawPhone: unknown, code: unknown): Promise<string> {
    const phone = normalizeChinaMobile(rawPhone);
    const key = this.digest('sms:phone:' + phone);
    // Return failures from the transaction so incorrect attempts are committed.
    const error = await this.db.tx(async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [phone]);
      const [row] = await q.query<{ phone: string; code_hash: string; expires_at: Date; attempts: number }>(
        'SELECT phone, code_hash, expires_at, attempts FROM sms_codes WHERE phone IN ($1, $2) ORDER BY sent_at DESC LIMIT 1 FOR UPDATE',
        [key, phone],
      );
      if (!row || !row.code_hash) return 'invalidCode';
      if (new Date(row.expires_at).getTime() <= this.now()) return 'codeExpired';
      if (row.attempts >= MAX_ATTEMPTS) return 'tooManyAttempts';
      // Read old hashes only for the remaining lifetime of an in-flight challenge.
      const candidate = typeof code !== 'string' || !/^\d{6}$/.test(code) ? '' :
        row.phone === phone ? createHash('sha256').update(`${phone}:${code}`).digest('hex') :
          this.digest(`sms:code:${phone}:${code}`);
      const stored = Buffer.from(row.code_hash);
      if (stored.length !== candidate.length || !timingSafeEqual(stored, Buffer.from(candidate))) {
        await q.query('UPDATE sms_codes SET attempts = attempts + 1 WHERE phone = $1', [row.phone]);
        return row.attempts + 1 >= MAX_ATTEMPTS ? 'tooManyAttempts' : 'invalidCode';
      }
      // Consume once but keep the resend deadline, including after a binding conflict.
      await q.query("UPDATE sms_codes SET code_hash = '' WHERE phone = $1", [row.phone]);
      return null;
    });
    if (error) throw new LoginError(error);
    return phone;
  }
}
