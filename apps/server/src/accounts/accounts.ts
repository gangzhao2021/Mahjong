/**
 * Accounts (PRD §19–§20, §22, §31): identities from every login method map to
 * one player; guests upgrade in place by linking; deletion removes personal
 * data and anonymizes the coin ledger.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Db, Queryable } from '../db/db';
import type { Wallet } from '../economy/wallet';
import { LoginError } from './providers';
import { MAX_AGE_MS, type SessionTokens } from './tokens';

export type Provider = 'guest' | 'apple' | 'google' | 'phone' | 'wechat';
export const PROVIDERS: readonly Provider[] = ['guest', 'apple', 'google', 'phone', 'wechat'];

export const PLAYER_AVATARS = ['🙂', '😎', '🐼', '🦊', '🐯', '🐸', '🐵', '🐧', '🐰', '🐻', '🐨', '🦁'];

export interface PlayerRow {
  id: string;
  nickname: string;
  avatar: string;
  status: 'active' | 'suspended';
  suspended_until: Date | string | null;
  banter_level: 'mild' | 'spicy' | 'quiet' | null;
  token_version: number;
  created_at: Date | string;
  last_login_at: Date | string | null;
  real_name_verified: boolean;
  birth_date: Date | string | null;
  id_hash: string | null;
  reward_day: number;
  last_reward_date: Date | string | null;
  rank_points: number;
  guardian_consent_at: Date | string | null;
  chat_suspended_until: Date | string | null;
}

export class AccountSuspendedError extends Error {
  constructor(readonly until: Date | null) {
    super('Account suspended');
  }
}

export function sessionFingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type LinkResult = { status: 'providerInUse' } | { status: 'linked' } | { status: 'alreadyLinked' } | { status: 'conflict'; otherPlayerId: string };

export type VerifiedIdentity =
  | { provider: 'wechat'; subject: string; openId: string; secret?: null }
  | { provider: Exclude<Provider, 'wechat'>; subject: string; secret?: string | null; openId?: never };

/** Serialize first use of either verified ID across login and linking. */
async function lockIdentity(q: Queryable, { provider, subject, openId }: VerifiedIdentity): Promise<string> {
  const keys = openId && subject !== openId ? [openId, subject].sort() : [subject];
  for (const key of keys) {
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [provider, key]);
  }
  if (!openId) return subject;

  const rows = await q.query<{ subject: string; wechat_openid: string | null }>(
    "SELECT subject, wechat_openid FROM identities WHERE provider = 'wechat' AND (subject IN ($1, $2) OR wechat_openid IN ($1, $2))",
    [subject, openId],
  );
  if (!rows.length) return subject;
  const existing = rows[0];
  // Never let one callback join two existing accounts or replace a known pair.
  if (rows.length > 1 || (existing.wechat_openid && existing.wechat_openid !== openId) ||
      (subject !== openId && existing.subject !== openId && existing.subject !== subject)) {
    throw new LoginError('identityInUse');
  }
  return existing.subject;
}

async function saveIdentity(q: Queryable, playerId: string, identity: VerifiedIdentity, existing?: string): Promise<void> {
  const { provider, subject, secret, openId } = identity;
  if (existing === undefined) {
    await q.query('INSERT INTO identities (provider, subject, player_id, secret, wechat_openid) VALUES ($1, $2, $3, $4, $5)',
      [provider, subject, playerId, secret ?? null, openId ?? null]);
  } else if (openId) {
    // Upgrade an openid-only record in place. Never downgrade a known unionid.
    await q.query(`UPDATE identities SET subject = $2, wechat_openid = $3
                   WHERE provider = 'wechat' AND subject = $1 AND (wechat_openid IS NULL OR subject <> $2)`,
      [existing, subject === openId ? existing : subject, openId]);
  } else if (secret) {
    await q.query('UPDATE identities SET secret = $3 WHERE provider = $1 AND subject = $2', [provider, subject, secret]);
  }
}

export class Accounts {
  constructor(
    private readonly db: Db,
    private readonly wallet: Wallet,
    private readonly tokens: SessionTokens,
    private readonly startingCoins: () => number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Logs in with an identity, creating the account (and its starting coins) on first use. */
  /** `english` picks the default nickname style for a new account ("Player1a2b" instead of "玩家1a2b"). */
  async login(identity: VerifiedIdentity, english = false): Promise<{ player: PlayerRow; token: string; created: boolean }> {
    const { player, created } = await this.db.tx(async (q) => {
      const { provider } = identity;
      const subject = await lockIdentity(q, identity);
      const found = await q.query<PlayerRow>(
        'SELECT p.* FROM identities i JOIN players p ON p.id = i.player_id WHERE i.provider = $1 AND i.subject = $2 FOR UPDATE OF p',
        [provider, subject],
      );
      if (found.length) {
        // Once a guest account is linked to Apple / Google / a phone, the device id alone no longer opens it:
        // it sits in plain app storage, while the account now holds progress worth protecting.
        if (provider === 'guest') {
          const linked = await q.query('SELECT 1 FROM identities WHERE player_id = $1 AND provider <> $2 LIMIT 1', [found[0].id, 'guest']);
          if (linked.length) throw new LoginError('guestLinked');
        }
        await saveIdentity(q, found[0].id, identity, subject);
        return { player: found[0], created: false };
      }
      const id = `p_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const nickname = `${english ? 'Player' : '玩家'}${id.slice(-4)}`;
      const avatar = PLAYER_AVATARS[Math.floor(Math.random() * PLAYER_AVATARS.length)];
      const rows = await q.query<PlayerRow>('INSERT INTO players (id, nickname, avatar) VALUES ($1, $2, $3) RETURNING *', [id, nickname, avatar]);
      await saveIdentity(q, id, identity);
      // Same starting coins for every login method (PRD §22).
      await this.wallet.open(q, id, this.startingCoins());
      return { player: rows[0], created: true };
    });

    const active = await this.ensureActive(player);
    await this.db.query('UPDATE players SET last_login_at = $2 WHERE id = $1', [player.id, this.now()]);
    return { player: active, token: this.tokens.sign(player.id, player.token_version), created };
  }

  /** Resolves a session token to an active player, or null. */
  async authenticate(token: unknown): Promise<PlayerRow | null> {
    const claims = this.tokens.verify(token);
    if (!claims || typeof token !== 'string') return null;
    const [player] = await this.db.query<PlayerRow>(
      'SELECT * FROM players WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM revoked_sessions WHERE fingerprint = $2)',
      [claims.playerId, sessionFingerprint(token)],
    );
    if (!player || player.token_version !== claims.version) return null;
    try {
      return await this.ensureActive(player);
    } catch {
      return null;
    }
  }

  async logout(token: string): Promise<void> {
    const claims = this.tokens.verify(token);
    if (!claims) return;
    await this.db.query(
      'INSERT INTO revoked_sessions (fingerprint, player_id, expires_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [sessionFingerprint(token), claims.playerId, new Date(claims.issuedAt + MAX_AGE_MS)],
    );
  }

  async get(playerId: string, q: Queryable = this.db): Promise<PlayerRow | null> {
    const rows = await q.query<PlayerRow>('SELECT * FROM players WHERE id = $1', [playerId]);
    return rows[0] ?? null;
  }

  async providers(playerId: string): Promise<Provider[]> {
    const rows = await this.db.query<{ provider: Provider }>('SELECT provider FROM identities WHERE player_id = $1 ORDER BY created_at', [playerId]);
    return rows.map((r) => r.provider);
  }

  async updateProfile(playerId: string, patch: { nickname?: string; avatar?: string; banterLevel?: PlayerRow['banter_level'] }): Promise<PlayerRow> {
    const sets: string[] = [];
    const params: unknown[] = [playerId];
    const add = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (patch.nickname !== undefined) add('nickname', patch.nickname);
    if (patch.avatar !== undefined) add('avatar', patch.avatar);
    if (patch.banterLevel !== undefined) add('banter_level', patch.banterLevel);
    if (!sets.length) return (await this.get(playerId))!;
    const rows = await this.db.query<PlayerRow>(`UPDATE players SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params);
    return rows[0];
  }

  /**
   * Links another login method to this account (guest upgrade, PRD §19).
   * If the identity already belongs to a different account, nothing changes:
   * the client asks the player whether to switch to that account instead.
   */
  async link(playerId: string, identity: VerifiedIdentity): Promise<LinkResult> {
    return this.db.tx(async (q) => {
      const { provider } = identity;
      const subject = await lockIdentity(q, identity);
      await q.query('SELECT id FROM players WHERE id = $1 FOR UPDATE', [playerId]);
      const owner = await q.query<{ player_id: string }>('SELECT player_id FROM identities WHERE provider = $1 AND subject = $2', [provider, subject]);
      if (owner.length) {
        if (owner[0].player_id !== playerId) return { status: 'conflict' as const, otherPlayerId: owner[0].player_id };
        if (provider === 'wechat') await saveIdentity(q, playerId, identity, subject);
        return { status: 'alreadyLinked' as const };
      }
      const existing = await q.query('SELECT 1 FROM identities WHERE player_id = $1 AND provider = $2', [playerId, provider]);
      if (existing.length || provider === 'guest') return { status: 'providerInUse' as const };
      await saveIdentity(q, playerId, identity);
      return { status: 'linked' as const };
    });
  }

  async identitySecrets(playerId: string): Promise<{ provider: Provider; subject: string; secret: string | null }[]> {
    return this.db.query('SELECT provider, subject, secret FROM identities WHERE player_id = $1', [playerId]);
  }

  /**
   * Deletes the account (PRD §19): profile, identities, wallet and pending
   * results go; ledger rows stay for the audit trail with the player
   * reference anonymized. Existing sessions become invalid.
   */
  async delete(playerId: string, keepLegalLogs = false): Promise<void> {
    const anonymous = `deleted:${createHash('sha256').update(playerId).digest('hex').slice(0, 16)}`;
    await this.db.tx(async (q) => {
      await q.query('UPDATE ledger SET player_id = $2, meta = NULL WHERE player_id = $1', [playerId, anonymous]);
      // Aggregated analytics stay, but no longer point at the person (PRD §19).
      await q.query('UPDATE play_sessions SET player_id = $2 WHERE player_id = $1', [playerId, anonymous]);
      await q.query('UPDATE moderation_events SET player_id = $2 WHERE player_id = $1', [playerId, anonymous]);
      if (!keepLegalLogs) {
        await q.query('DELETE FROM chat_log WHERE player_id = $1', [playerId]);
        await q.query('DELETE FROM login_events WHERE player_id = $1', [playerId]);
      }
      await q.query('DELETE FROM players WHERE id = $1', [playerId]);
    });
  }

  async setGuardianConsent(playerId: string, guardianIdHash: string, at: Date): Promise<void> {
    await this.db.query('UPDATE players SET guardian_consent_at = $2, guardian_id_hash = $3 WHERE id = $1', [playerId, at, guardianIdHash]);
  }

  async setRealName(playerId: string, birthDate: string, idHash: string): Promise<void> {
    await this.db.query('UPDATE players SET real_name_verified = true, birth_date = $2, id_hash = $3 WHERE id = $1', [playerId, birthDate, idHash]);
  }

  private async ensureActive(player: PlayerRow): Promise<PlayerRow> {
    if (player.status !== 'suspended') return player;
    const until = player.suspended_until ? new Date(player.suspended_until) : null;
    if (until && until <= this.now()) {
      const rows = await this.db.query<PlayerRow>("UPDATE players SET status = 'active', suspended_until = NULL WHERE id = $1 RETURNING *", [player.id]);
      return rows[0];
    }
    throw new AccountSuspendedError(until);
  }
}
