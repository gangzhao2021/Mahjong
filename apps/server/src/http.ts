/**
 * HTTP API for accounts and economy. Gameplay stays on the WebSocket.
 * All auth is `Authorization: Bearer <session token>`.
 */
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { invitePage, isRoomCode } from './invite';
import { legalPage } from './legal';
import { registerAdminRoutes, type AdminDeps } from './admin/routes';
import type { Moderator } from '@mahjong/dialogue';
import { BANTER_LEVELS } from '@mahjong/dialogue';
import type { CharacterRelation, LoginMethod } from '@mahjong/protocol';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createHmac } from 'node:crypto';
import { AccountSuspendedError, PLAYER_AVATARS, type PlayerRow, type VerifiedIdentity } from './accounts/accounts';
import { exchangeWechatCode, LoginError, verifyAppleIdToken, verifyGoogleIdToken } from './accounts/providers';
import { ageOn, hashIdNumber, parseIdNumber } from './china/compliance';
import { AlreadyClaimedError } from './economy/rewards';
import { NothingToClaimError } from './economy/achievements';
import type { Lobby } from './lobby';
import { accountSummary, guardianRequired, loginMethods, serverInfo, type Services } from './services';

/** Identity checks, injectable so tests don't call Apple / Google / WeChat. */
export interface IdentityVerifiers {
  apple(identityToken: unknown): Promise<string>;
  google(idToken: unknown): Promise<string>;
  wechat(code: unknown): ReturnType<typeof exchangeWechatCode>;
}

export function defaultVerifiers(s: Services): IdentityVerifiers {
  return {
    apple: async (t) => (await verifyAppleIdToken(t, s.auth.appleClientIds)).subject,
    google: async (t) => (await verifyGoogleIdToken(t, s.auth.googleClientIds)).subject,
    wechat: (c) => exchangeWechatCode(c, s.auth.wechat),
  };
}

type Body = Record<string, unknown>;

class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
  }
}

export interface HttpOptions {
  verifiers?: IdentityVerifiers;
  /** Admin API + dashboard (PRD §28); omitted in some tests. */
  admin?: Omit<AdminDeps, 'services' | 'lobby'>;
  /** Trust X-Forwarded-For from the reverse proxy (needed for the admin IP allowlist). */
  trustProxy?: boolean;
}

const ADMIN_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../admin/dist');

export function buildHttp(s: Services, lobby: Lobby, moderator: Moderator, options: HttpOptions = {}): FastifyInstance {
  const verifiers = options.verifiers ?? defaultVerifiers(s);
  const app = Fastify({ bodyLimit: 16 * 1024, logger: false, trustProxy: options.trustProxy ?? false });
  // The game API is called from the app / web client on other origins. Admin routes rely on a
  // SameSite=Strict cookie and are never readable cross-origin (no credentials are allowed).
  void app.register(cors, { origin: true, methods: ['GET', 'POST', 'PATCH', 'DELETE'] });

  if (options.admin) {
    registerAdminRoutes(app, { ...options.admin, services: s, lobby });
    if (existsSync(ADMIN_DIST)) {
      void app.register(fastifyStatic, { root: ADMIN_DIST, prefix: '/admin/', decorateReply: false });
      app.get('/admin', (_req, reply) => reply.redirect('/admin/'));
    }
  }

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof HttpError) return reply.status(error.status).send({ error: error.code, ...error.extra });
    if (error instanceof LoginError) {
      if (error.code === 'identityInUse') return reply.status(409).send({ error: error.code });
      const status = error.code === 'notConfigured' || error.code === 'providerError' ? 503 : error.code === 'rateLimited' ? 429 : 400;
      return reply.status(status).send({ error: error.code, retryAfterMs: error.retryAfterMs });
    }
    if (error instanceof AccountSuspendedError) return reply.status(403).send({ error: 'suspended', until: error.until?.getTime() ?? null });
    if ((error as { validation?: unknown }).validation || (error as { statusCode?: number }).statusCode === 400) {
      return reply.status(400).send({ error: 'badRequest' });
    }
    console.error('HTTP error:', error);
    return reply.status(500).send({ error: 'serverError' });
  });

  const body = (req: FastifyRequest): Body => (req.body && typeof req.body === 'object' ? (req.body as Body) : {});

  const requirePlayer = async (req: FastifyRequest): Promise<PlayerRow> => {
    const header = req.headers.authorization ?? '';
    const player = await s.accounts.authenticate(header.startsWith('Bearer ') ? header.slice(7) : '');
    if (!player) throw new HttpError(401, 'unauthorized');
    return player;
  };

  /** Turns login credentials into a verified (provider, subject). */
  const resolveIdentity = async (method: unknown, b: Body): Promise<VerifiedIdentity> => {
    if (!loginMethods(s.region).includes(method as LoginMethod)) throw new HttpError(400, 'methodUnavailable');
    switch (method as LoginMethod) {
      case 'guest': {
        const deviceId = b.deviceId;
        if (typeof deviceId !== 'string' || deviceId.length < 8 || deviceId.length > 128) throw new HttpError(400, 'badRequest');
        return { provider: 'guest', subject: deviceId, secret: null };
      }
      case 'apple': {
        const subject = await verifiers.apple(b.identityToken);
        // Keep a refresh token so the account's Apple authorization can be revoked on deletion.
        const secret = s.auth.apple && typeof b.authorizationCode === 'string' ? await s.auth.apple.exchange(b.authorizationCode).catch(() => { throw new LoginError('providerError'); }) : null;
        return { provider: 'apple', subject, secret };
      }
      case 'google':
        return { provider: 'google', subject: await verifiers.google(b.idToken), secret: null };
      case 'wechat':
        return { provider: 'wechat', ...await verifiers.wechat(b.code) };
      case 'phone': {
        const phone = await s.sms.verify(b.phone, b.code);
        // Store a keyed hash, not the phone number itself.
        return { provider: 'phone', subject: createHmac('sha256', s.auth.idHashSecret).update(phone).digest('hex'), secret: null };
      }
    }
  };

  const respond = async (player: PlayerRow, token?: string) => ({ ...(token ? { token } : {}), account: await accountSummary(s, player) });

  // Liveness: no I/O, so its latency tracks the event loop (the load test measures it).
  app.get('/health', async () => ({ ok: true }));

  /** Readiness for monitors and the container healthcheck: the database answers within 3 s. */
  app.get('/health/ready', async (_req, reply: FastifyReply) => {
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), 3000)));
    try {
      await Promise.race([s.db.query('SELECT 1'), timeout]);
      return { ok: true, dbMs: Date.now() - started, uptimeS: Math.round(process.uptime()), ...lobby.stats };
    } catch (error) {
      return reply.status(503).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      clearTimeout(timer);
    }
  });

  /** Client crash reports; the session is optional (crashes can happen before login). */
  app.post('/telemetry/errors', async (req, reply: FastifyReply) => {
    const header = req.headers.authorization ?? '';
    const player = header.startsWith('Bearer ') ? await s.accounts.authenticate(header.slice(7)).catch(() => null) : null;
    const accepted = await s.crashes.record(req.ip, player?.id ?? null, req.body);
    return reply.status(accepted ? 202 : 429).send({ ok: accepted });
  });
  app.get('/config', async () => {
    const info = serverInfo(s);
    if (!options.verifiers) {
      info.loginMethods = info.loginMethods.filter((method) => {
        if (method === 'apple') return s.auth.appleClientIds.length > 0;
        if (method === 'google') return s.auth.googleClientIds.length > 0;
        if (method === 'wechat') return !!s.auth.wechat;
        return true;
      });
    }
    return info;
  });

  for (const name of ['privacy', 'terms', 'sdks'] as const) {
    app.get(`/legal/${name}`, (req, reply) => {
      const lang = (req.query as { lang?: string }).lang === 'en' ? 'en' : 'zh';
      return reply.type('text/html; charset=utf-8').send(legalPage(name, s.region, lang));
    });
  }

  /** Friend-room invite links (shared into chat apps): a landing page that opens the app or the web version. */
  app.get('/join/:code', (req, reply) => {
    const { code } = req.params as { code: string };
    if (!isRoomCode(code)) return reply.status(404).send({ error: 'notFound' });
    const query = (req.query as { lang?: string }).lang;
    const lang = query === 'en' || (!query && !/zh/i.test(req.headers['accept-language'] ?? 'zh')) ? 'en' : 'zh';
    return reply.type('text/html; charset=utf-8').send(invitePage(code, process.env.WEB_CLIENT_URL ?? null, s.region === 'china' ? 'zh' : lang));
  });

  // Separate budgets so SMS retries cannot lock a player out of other sign-in methods.
  const authLimit = Number(process.env.AUTH_RATE_LIMIT) || 30;
  const attempts = new Map<string, number[]>();
  function checkAttempts(key: string, limit: number) {
    const now = s.now().getTime();
    const windowMs = 600_000;
    const recent = (attempts.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) throw new HttpError(429, 'rateLimited', { retryAfterMs: recent[0] + windowMs - now });
    recent.push(now);
    attempts.delete(key);
    attempts.set(key, recent);
    if (attempts.size > 50_000) attempts.delete(attempts.keys().next().value!);
  }

  app.post('/auth/:method', async (req) => {
    const { method } = req.params as { method: string };
    checkAttempts('login:' + req.ip, authLimit);
    const identity = await resolveIdentity(method, body(req));
    const english = s.region === 'global' && (body(req) as { locale?: string }).locale === 'en';
    const { player, token } = await s.accounts.login(identity, english);
    await s.db.query('INSERT INTO login_events (player_id, method, ip) VALUES ($1, $2, $3)', [player.id, method, req.ip]);
    return respond(player, token);
  });

  app.post('/auth/sms/send', async (req) => {
    if (!loginMethods(s.region).includes('phone')) throw new HttpError(400, 'methodUnavailable');
    checkAttempts('sms:' + req.ip, 10);
    return { ok: true, ...await s.sms.send(body(req).phone) };
  });

  app.get('/account', async (req) => respond(await requirePlayer(req)));

  app.post('/account/logout', async (req) => {
    const player = await requirePlayer(req);
    const token = req.headers.authorization!.slice(7);
    await s.accounts.logout(token);
    lobby.endSession(player.id, token);
    return { ok: true };
  });

  app.patch('/account', async (req) => {
    const player = await requirePlayer(req);
    const b = body(req);
    const patch: { nickname?: string; avatar?: string; banterLevel?: PlayerRow['banter_level'] } = {};
    if (b.nickname !== undefined) {
      const nickname = typeof b.nickname === 'string' ? b.nickname.trim() : '';
      if ([...nickname].length < 2 || [...nickname].length > 12) throw new HttpError(400, 'invalidNickname');
      if (!(await moderator.check(nickname, 'nickname')).allowed) throw new HttpError(400, 'nicknameRejected');
      patch.nickname = nickname;
    }
    if (b.avatar !== undefined) {
      if (!PLAYER_AVATARS.includes(b.avatar as string)) throw new HttpError(400, 'invalidAvatar');
      patch.avatar = b.avatar as string;
    }
    if (b.banterLevel !== undefined) {
      if (!BANTER_LEVELS.includes(b.banterLevel as never)) throw new HttpError(400, 'badRequest');
      patch.banterLevel = b.banterLevel as PlayerRow['banter_level'];
    }
    return respond(await s.accounts.updateProfile(player.id, patch));
  });

  /** Guest upgrade (PRD §19): attach another login method to this same account. */
  app.post('/account/link/:method', async (req) => {
    const player = await requirePlayer(req);
    const { method } = req.params as { method: string };
    if (method === 'guest') throw new HttpError(400, 'methodUnavailable');
    checkAttempts('link:' + player.id, authLimit);
    const identity = await resolveIdentity(method, body(req));
    const result = await s.accounts.link(player.id, identity);
    if (result.status === 'providerInUse') throw new HttpError(409, 'providerInUse');
    if (result.status === 'conflict') throw new HttpError(409, 'identityInUse');
    const response = await respond((await s.accounts.get(player.id))!);
    lobby.syncAccount(response.account);
    return response;
  });

  /** Real-name verification (China build, Appendix D.2). Only a keyed hash of the ID is stored. */
  app.post('/account/real-name', async (req) => {
    const player = await requirePlayer(req);
    if (s.region !== 'china') throw new HttpError(400, 'notRequired');
    const b = body(req);
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const idNumber = typeof b.idNumber === 'string' ? b.idNumber.trim() : '';
    const birthDate = parseIdNumber(idNumber);
    if (!name || !birthDate) throw new HttpError(400, 'invalidIdNumber');
    if (!(await s.realName.verify(name, idNumber))) throw new HttpError(400, 'verificationFailed');
    await s.accounts.setRealName(player.id, birthDate, hashIdNumber(idNumber, s.auth.idHashSecret));
    return respond((await s.accounts.get(player.id))!);
  });

  /** Under 14: a verified adult guardian consents before play (Appendix D.2). The guardian's ID is not stored, only its keyed hash. */
  app.post('/account/guardian-consent', async (req) => {
    const player = await requirePlayer(req);
    if (!guardianRequired(s, player)) throw new HttpError(400, 'notRequired');
    const b = body(req);
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const idNumber = typeof b.idNumber === 'string' ? b.idNumber.trim() : '';
    const birthDate = parseIdNumber(idNumber);
    if (!name || !birthDate) throw new HttpError(400, 'invalidIdNumber');
    if (ageOn(birthDate, s.now(), s.china.utcOffsetHours) < 18) throw new HttpError(400, 'guardianNotAdult');
    if (!(await s.realName.verify(name, idNumber))) throw new HttpError(400, 'verificationFailed');
    await s.accounts.setGuardianConsent(player.id, hashIdNumber(idNumber, s.auth.idHashSecret), s.now());
    return respond((await s.accounts.get(player.id))!);
  });

  app.post('/rewards/claim', async (req, reply: FastifyReply) => {
    const player = await requirePlayer(req);
    try {
      const claim = await s.rewards.claim(player.id, s.now());
      const account = await accountSummary(s, (await s.accounts.get(player.id))!);
      lobby.syncAccount(account);
      return { amount: claim.amount, account };
    } catch (error) {
      if (error instanceof AlreadyClaimedError) return reply.status(409).send({ error: 'alreadyClaimed' });
      throw error;
    }
  });

  /** Recent finished hands, the replay of one of them, and lifetime stats. */
  app.get('/history', async (req) => {
    const player = await requirePlayer(req);
    return { hands: await s.history.list(player.id) };
  });

  app.get('/history/:gameId/:handIndex', async (req) => {
    const player = await requirePlayer(req);
    const { gameId, handIndex } = req.params as { gameId: string; handIndex: string };
    const replay = await s.history.replay(player.id, gameId, Number(handIndex));
    if (!replay) throw new HttpError(404, 'notFound');
    return replay;
  });

  /** The AI characters this player keeps meeting, with head-to-head numbers. */
  app.get('/relationships', async (req) => {
    const player = await requirePlayer(req);
    const rows = await s.memory.relationships(player.id);
    const roster = new Map(lobby.characters.map((c) => [c.id, c]));
    const relations: CharacterRelation[] = rows
      .filter((r) => roster.has(r.character_id))
      .map((r) => {
        const c = roster.get(r.character_id)!;
        return {
          characterId: r.character_id,
          name: c.name,
          nameEn: c.nameEn ?? null,
          avatar: c.avatar,
          handsTogether: r.hands_together,
          gamesTogether: r.games_together,
          theirWins: r.character_wins,
          myWins: r.player_wins,
          iDealtIn: r.dealt_in_by_player,
          theyDealtIn: r.dealt_in_to_player,
          lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).getTime() : null,
        };
      });
    return { relations };
  });

  /** Achievements (paid automatically; claim covers anything earned but not yet paid). */
  app.get('/achievements', async (req) => {
    const player = await requirePlayer(req);
    return await s.achievements.status(player.id);
  });

  app.post('/achievements/claim', async (req, reply: FastifyReply) => {
    const player = await requirePlayer(req);
    const b = body(req);
    if (typeof b.id !== 'string') throw new HttpError(400, 'badRequest');
    try {
      const amount = await s.achievements.claim(player.id, b.id);
      const account = await accountSummary(s, (await s.accounts.get(player.id))!);
      lobby.syncAccount(account);
      return { amount, achievements: await s.achievements.status(player.id), account };
    } catch (error) {
      if (error instanceof NothingToClaimError) return reply.status(409).send({ error: 'nothingToClaim' });
      throw error;
    }
  });

  app.get('/stats', async (req) => {
    const player = await requirePlayer(req);
    return await s.history.stats(player.id);
  });

  app.get('/ledger', async (req) => {
    const player = await requirePlayer(req);
    const limit = Number((req.query as { limit?: string }).limit ?? 50);
    return { entries: await s.wallet.history(player.id, Number.isFinite(limit) ? limit : 50) };
  });

  /** Account deletion (PRD §19, App Store / Google Play / PIPL). */
  app.delete('/account', async (req, reply: FastifyReply) => {
    const player = await requirePlayer(req);
    if (s.auth.apple) {
      for (const identity of await s.accounts.identitySecrets(player.id)) {
        if (identity.provider === 'apple' && identity.secret) {
          await s.auth.apple.revoke(identity.secret).catch((e) => console.error('Apple token revocation failed:', e));
        }
      }
    }
    lobby.closePlayer(player.id);
    // China keeps login and chat logs for the legal retention period (Appendix D.6).
    await s.accounts.delete(player.id, s.region === 'china');
    return reply.status(204).send();
  });

  return app;
}
