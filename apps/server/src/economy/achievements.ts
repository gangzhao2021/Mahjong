/**
 * Achievements: milestones that unlock by playing (no chores, no daily
 * quotas) and pay their coins automatically, once each — guarded by the
 * ledger's unique ref. `claim` remains for anything earned but not yet paid.
 */
import type { HandResult, Pattern, Seat } from '@mahjong/engine';
import type { AchievementId, AchievementStatus, AchievementsStatus, EarnedReward } from '@mahjong/protocol';
import type { Db } from '../db/db';
import type { Wallet } from './wallet';

export const ACHIEVEMENTS: { id: AchievementId; reward: number }[] = [
  { id: 'firstWin', reward: 300 },
  { id: 'firstSelfDraw', reward: 300 },
  { id: 'firstKong', reward: 300 },
  { id: 'duiDuiHu', reward: 500 },
  { id: 'qiDui', reward: 800 },
  { id: 'qingYiSe', reward: 1000 },
  { id: 'gangShangHua', reward: 1000 },
  { id: 'bigWin', reward: 1500 },
  { id: 'wins10', reward: 1000 },
  { id: 'wins50', reward: 3000 },
  { id: 'games10', reward: 1000 },
];

/** A win of at least this many fan earns "bigWin". */
const BIG_WIN_FAN = 3;

/** Patterns that count for each pattern achievement (the stronger forms include the weaker). */
const PATTERN_ACHIEVEMENTS: [AchievementId, Pattern[]][] = [
  ['duiDuiHu', ['duiDuiHu', 'qingDui', 'jiangDui', 'jinGouDiao']],
  ['qiDui', ['qiDui', 'longQiDui', 'qingQiDui', 'qingLongQiDui']],
  ['qingYiSe', ['qingYiSe', 'qingDui', 'qingQiDui', 'qingLongQiDui']],
  ['gangShangHua', ['gangShangHua']],
];

export function handAchievements(seat: Seat, result: HandResult): Set<AchievementId> {
  const earned = new Set<AchievementId>();
  for (const win of result.wins) {
    if (win.seat !== seat) continue;
    earned.add('firstWin');
    if (win.selfDraw) earned.add('firstSelfDraw');
    for (const [id, patterns] of PATTERN_ACHIEVEMENTS) if (win.patterns.some((p) => patterns.includes(p))) earned.add(id);
    if (win.fan >= BIG_WIN_FAN) earned.add('bigWin');
  }
  const kongPaid = result.payments.some((p) => p.to === seat && (p.reason === 'directKong' || p.reason === 'addedKong' || p.reason === 'concealedKong'));
  if (kongPaid) earned.add('firstKong');
  return earned;
}

export function milestones(wins: number, games: number): AchievementId[] {
  const ids: AchievementId[] = [];
  if (wins >= 10) ids.push('wins10');
  if (wins >= 50) ids.push('wins50');
  if (games >= 10) ids.push('games10');
  return ids;
}

export class NothingToClaimError extends Error {
  constructor() {
    super('Nothing to claim');
  }
}

export class Achievements {
  constructor(
    private readonly db: Db,
    private readonly wallet: Wallet,
  ) {}

  /** Unlocks whatever a finished hand earned and pays it straight away. */
  async recordHand(playerId: string, seat: Seat, result: HandResult): Promise<EarnedReward[]> {
    const earned = handAchievements(seat, result);
    // Lifetime counts come from the profile the memory layer keeps up to date (written before this runs).
    const profile = (await this.db.query<{ wins: number; games_played: number }>('SELECT wins, games_played FROM player_profiles WHERE player_id = $1', [playerId]))[0];
    if (profile) for (const id of milestones(profile.wins, profile.games_played)) earned.add(id);
    for (const id of earned) {
      await this.db.query('INSERT INTO player_achievements (player_id, achievement_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [playerId, id]);
    }
    return this.payDue(playerId);
  }

  /** Pays every earned achievement not yet paid. */
  async payDue(playerId: string): Promise<EarnedReward[]> {
    const { achievements } = await this.status(playerId);
    const paid: EarnedReward[] = [];
    for (const a of achievements.filter((x) => x.unlockedAt !== null && !x.claimed && !x.needsReview)) {
      try {
        paid.push({ kind: 'achievement', id: a.id, amount: await this.claim(playerId, a.id) });
      } catch (error) {
        if (!(error instanceof NothingToClaimError)) throw error;
      }
    }
    return paid;
  }

  async status(playerId: string): Promise<AchievementsStatus> {
    // A paid receipt remains authoritative even when an older unlock row is missing.
    const rows = await this.db.query<{
      id: string; unlocked_at: Date | null; claimed: boolean | null; amount: string | null;
      paid_at: Date | null; backfill: boolean; conflict: boolean;
    }>(
      `WITH receipts AS (
         SELECT ref, amount, created_at, meta FROM ledger WHERE player_id = $1 AND type = 'achievementReward'
       )
       SELECT ids.id, a.unlocked_at, a.claimed, r.amount, r.created_at AS paid_at,
         r.meta->>'source' = 'history' AS backfill,
         EXISTS (SELECT 1 FROM receipts x WHERE
           (x.meta->>'achievement' = ids.id AND x.ref IS DISTINCT FROM ids.id)
           OR (x.ref = ids.id AND x.meta->>'achievement' <> ids.id)
           OR (x.ref IS NULL AND x.meta->>'achievement' IS NULL)) AS conflict
       FROM unnest($2::text[]) AS ids(id)
       LEFT JOIN player_achievements a ON a.player_id = $1 AND a.achievement_id = ids.id
       LEFT JOIN receipts r ON r.ref = ids.id`,
      [playerId, ACHIEVEMENTS.map((a) => a.id)],
    );
    const achievements = ACHIEVEMENTS.map((a): AchievementStatus => {
      const row = rows.find((r) => r.id === a.id)!;
      const date = row.unlocked_at ?? row.paid_at;
      const paid = row.amount !== null && Number(row.amount) > 0;
      return {
        id: a.id, reward: paid ? Number(row.amount) : a.reward,
        unlockedAt: date ? new Date(date).getTime() : null, claimed: paid,
        ...(paid ? { paidAt: new Date(row.paid_at!).getTime() } : {}),
        ...(row.backfill ? { backfilled: true } : {}),
        ...(row.conflict || (!paid && (row.claimed || row.amount !== null)) ? { needsReview: true } : {}),
      };
    });
    return { achievements };
  }

  /** Pays an earned achievement; throws NothingToClaimError if it isn't earned or was already paid. */
  async claim(playerId: string, id: string): Promise<number> {
    const achievement = ACHIEVEMENTS.find((a) => a.id === id);
    if (!achievement) throw new NothingToClaimError();
    const amount = await this.db.tx(async (q) => {
      const rows = await q.query<{ claimed: boolean }>('SELECT claimed FROM player_achievements WHERE player_id = $1 AND achievement_id = $2 FOR UPDATE', [
        playerId,
        id,
      ]);
      if (!rows.length || rows[0].claimed) throw new NothingToClaimError();
      const conflict = await q.query(
        `SELECT 1 FROM ledger WHERE player_id = $1 AND type = 'achievementReward'
         AND (ref = $2 OR meta->>'achievement' = $2 OR (ref IS NULL AND meta->>'achievement' IS NULL)) LIMIT 1`,
        [playerId, id],
      );
      if (conflict.length) throw new NothingToClaimError();
      const change = await this.wallet.apply(playerId, achievement.reward, 'achievementReward', id, { achievement: id }, q);
      await q.query('UPDATE player_achievements SET claimed = true WHERE player_id = $1 AND achievement_id = $2', [playerId, id]);
      return change.duplicate ? null : change.applied;
    });
    if (amount === null) throw new NothingToClaimError();
    return amount;
  }
}
