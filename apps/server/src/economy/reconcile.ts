/** Offline reconciliation. Each account is checked and, if requested, repaired in one transaction. */
import { isDeepStrictEqual } from 'node:util';
import { replayHand } from '@mahjong/engine';
import { extractHandMemory } from '@mahjong/dialogue';
import type { AchievementId } from '@mahjong/protocol';
import type { Db } from '../db/db';
import { verifiedSeat } from '../history';
import type { HandLog } from '../store';
import { ACHIEVEMENTS, handAchievements, milestones } from './achievements';
import { gameDay, type EconomyConfig } from './config';
import { Wallet } from './wallet';

interface HistoricalHand {
  game_id: string;
  hand_index: number;
  ended_at: Date;
  log: HandLog;
}

function verify(playerId: string, row: HistoricalHand) {
  const log = row.log;
  if (log.playerId !== playerId || log.gameId !== row.game_id || log.handIndex !== row.hand_index) return;
  if (!Number.isInteger(log.handIndex) || log.handIndex < 0 || log.handIndex >= log.ruleSet.handsPerGame) return;
  const seat = verifiedSeat(log);
  if (seat === undefined || !log.ruleSet.seats.includes(seat) || !log.result) return;
  const replay = replayHand(log, log.actions);
  // Optional fields with undefined values disappear when persisted as JSON.
  if (!replay.result || !isDeepStrictEqual(JSON.parse(JSON.stringify(replay.result)), log.result)) return;
  const { stats } = extractHandMemory({ humanSeat: seat, playerName: '', characters: [], result: replay.result });
  return { stats, points: replay.result.deltas[seat], earned: handAchievements(seat, replay.result) };
}

export async function reconcilePlayer(db: Db, playerId: string, economy: EconomyConfig, apply = false) {
  return db.tx(async (q) => {
    if (!apply) await q.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const lock = apply ? ' FOR UPDATE' : '';
    const [player] = await q.query<{ last: string | null }>(
      'SELECT last_reward_date::text AS last FROM players WHERE id = $1' + lock, [playerId],
    );
    if (!player) throw new Error('Unknown player');
    const unlocks = await q.query<{ id: AchievementId; claimed: boolean; unlocked_at: Date }>(
      'SELECT achievement_id AS id, claimed, unlocked_at FROM player_achievements WHERE player_id = $1 ORDER BY achievement_id' + lock, [playerId],
    );
    const [wallet] = await q.query<{ balance: string }>('SELECT balance FROM wallets WHERE player_id = $1' + lock, [playerId]);
    const ledger = await q.query<{
      type: string; amount: string; balance_after: string; ref: string | null; meta: { achievement?: string; points?: number; stake?: { multiplier?: number } } | null; created_at: Date;
    }>('SELECT type, amount, balance_after, ref, meta, created_at FROM ledger WHERE player_id = $1 ORDER BY id', [playerId]);
    const issues = new Set<string>();
    const daily = new Set<string>();
    const receipts = new Map<string, Date>();
    const settlements = new Map<string, { points: number; multiplier: number }>();
    let balance = 0;
    if (ledger[0]?.type !== 'startingCoins') issues.add('missingOpeningBalance');
    if (ledger.slice(1).some((e) => e.type === 'startingCoins')) issues.add('duplicateOpeningBalance');
    for (const entry of ledger) {
      if (entry.type === 'handSettlement') {
        const points = entry.meta?.points;
        const multiplier = entry.meta?.stake?.multiplier;
        if (!entry.ref || settlements.has(entry.ref) || !points || !multiplier || multiplier < 0 ||
            !Number.isSafeInteger(points * multiplier) || Math.max(-balance, points * multiplier) !== Number(entry.amount)) {
          issues.add('invalidSettlement');
        } else settlements.set(entry.ref, { points, multiplier });
      }
      balance += Number(entry.amount);
      if (!Number.isSafeInteger(balance) || balance < 0 || balance !== Number(entry.balance_after)) issues.add('ledgerMismatch');
      if (entry.type === 'adminAdjustment') issues.add('manualAdjustment');
      if (entry.type === 'loginReward') {
        if (!entry.ref || !/^\d{4}-\d{2}-\d{2}$/.test(entry.ref) || daily.has(entry.ref)) issues.add('invalidDailyReceipt');
        else daily.add(entry.ref);
      }
      if (entry.type !== 'achievementReward') continue;
      const id = entry.ref;
      if (!id || !ACHIEVEMENTS.some((a) => a.id === id) || Number(entry.amount) <= 0 ||
          (entry.meta?.achievement && entry.meta.achievement !== id) || receipts.has(id)) {
        issues.add('invalidAchievementReceipt');
      } else receipts.set(id, entry.created_at);
    }
    if (!wallet || Number(wallet.balance) !== balance) issues.add('walletMismatch');
    if (([...daily].sort().at(-1) ?? null) !== player.last) issues.add('dailyCursorMismatch');
    const sessions = await q.query<{ started_at: Date }>('SELECT started_at FROM play_sessions WHERE player_id = $1', [playerId]);
    // A session is not proof of the historical reward schedule or of automatic login eligibility.
    const missingDays = new Set(sessions.map((s) => gameDay(new Date(s.started_at), economy)).filter((day) => !daily.has(day)));
    if (missingDays.size) issues.add('unconfirmedLoginDays');

    const rows = await q.query<HistoricalHand>(
      'SELECT game_id, hand_index, ended_at, log FROM hand_history WHERE player_id = $1 ORDER BY ended_at, game_id, hand_index', [playerId],
    );
    const evidence = new Map<AchievementId, Date>();
    const games = new Map<string, { count: number; size: number }>();
    const totals = { hands_played: 0, games_played: 0, wins: 0, self_draws: 0, deal_ins: 0, big_wins: 0, hua_zhu: 0 };
    for (const row of rows) {
      let checked;
      try { checked = verify(playerId, row); } catch { checked = undefined; }
      if (!checked) {
        issues.add('unverifiedHand');
        continue;
      }
      const { stats, earned, points } = checked;
      const settlement = settlements.get(`${row.game_id}:${row.hand_index}`);
      // Old hands omitted the multiplier. Never substitute today's table settings.
      const multiplier = row.log.stake?.multiplier;
      if (settlement && (points !== settlement.points || (multiplier !== undefined && multiplier !== settlement.multiplier))) {
        issues.add('settlementMismatch');
      } else if (!settlement && points && multiplier) issues.add('missingSettlement');
      totals.hands_played++;
      totals.wins += stats.wins;
      totals.self_draws += stats.selfDraws;
      totals.deal_ins += stats.dealIns;
      totals.big_wins += stats.bigWins;
      totals.hua_zhu += stats.huaZhu;
      // The primary key ensures distinct indices. Only complete games count.
      const game = games.get(row.game_id) ?? { count: 0, size: row.log.ruleSet.handsPerGame };
      if (game.size !== row.log.ruleSet.handsPerGame) issues.add('inconsistentGameLength');
      game.count++;
      games.set(row.game_id, game);
      if (game.count === game.size) totals.games_played++;
      for (const id of [...earned, ...milestones(totals.wins, totals.games_played)]) {
        if (!evidence.has(id)) evidence.set(id, row.ended_at);
      }
    }
    const [profile] = await q.query<typeof totals>('SELECT * FROM player_profiles WHERE player_id = $1', [playerId]);
    // Retention can remove old hands. A lifetime count above the observed count is not proof of overpayment.
    const differences = (Object.keys(totals) as (keyof typeof totals)[]).filter((k) => totals[k] !== (profile?.[k] ?? 0));
    if (differences.length) issues.add('profileDiffersFromRetainedHands');
    const due: AchievementId[] = [];
    const repair: AchievementId[] = [];
    for (const { id } of ACHIEVEMENTS) {
      const unlocked = unlocks.find((a) => a.id === id);
      if (receipts.has(id)) {
        if (!unlocked?.claimed) repair.push(id);
      } else if (unlocked?.claimed) {
        issues.add('claimedWithoutReceipt');
      } else if (unlocked || evidence.has(id)) due.push(id);
    }

    // Never infer a debit, recreate a login cycle, or pay through conflicting financial evidence.
    const blocked = [...issues].some((i) => !['profileDiffersFromRetainedHands', 'unconfirmedLoginDays', 'unverifiedHand'].includes(i));
    let paid = 0;
    if (apply && !blocked) {
      const service = new Wallet(db);
      for (const id of [...repair, ...due]) {
        const date = evidence.get(id) ?? receipts.get(id) ?? unlocks.find((u) => u.id === id)!.unlocked_at;
        await q.query(
          `INSERT INTO player_achievements (player_id, achievement_id, unlocked_at, claimed) VALUES ($1, $2, $3, true)
           ON CONFLICT (player_id, achievement_id) DO UPDATE SET claimed = true`,
          [playerId, id, date],
        );
        if (receipts.has(id)) continue;
        const reward = ACHIEVEMENTS.find((a) => a.id === id)!.reward;
        const change = await service.apply(playerId, reward, 'achievementReward', id, { achievement: id, source: 'history' }, q);
        if (!change.duplicate) paid += change.applied;
      }
    }
    return {
      totals, skipped: rows.length - totals.hands_played, balance, receipts: receipts.size, daily: daily.size,
      missingDays: missingDays.size, differences, issues: [...issues], blocked, due, repair, paid,
    };
  });
}
