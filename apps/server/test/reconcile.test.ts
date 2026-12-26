import { describe, expect, it, vi } from 'vitest';
import { ACHIEVEMENTS } from '../src/economy/achievements';
import { reconcilePlayer } from '../src/economy/reconcile';
import { Wallet } from '../src/economy/wallet';
import { Client, FAST, gameOver, guestLogin, playAsBot, startServer } from './helpers';

describe('historical rewards', () => {
  it('requires a verified replay and a known seat, then pays missing unlocks once', async () => {
    const server = await startServer(FAST);
    const { db, accounts, economy, history, achievements, wallet } = server.services;
    const client = await Client.connect(server);
    await client.helloWithToken(await guestLogin(server, 'device-replay'));
    playAsBot(client);
    client.send({ type: 'startGame', options: { private: { handsPerGame: 2, baseScore: 0 } } });
    await client.next(gameOver);
    await Promise.all([...server.lobby.settling]);

    const playerId = (await accounts.authenticate(await guestLogin(server, 'device-old-hand')))!.id;
    const log = server.hands.logs.find((l) => l.result?.wins.length)!;
    const mySeat = log.result!.wins[0].seat;
    const seats = log.seats.map((s) => ({ ...s, isHuman: true }));
    const old = { ...log, seats, playerId, mySeat: undefined };
    await history.save(old);
    expect((await history.list(playerId))[0]).toMatchObject({ seatUnknown: true, myWin: null });
    expect((await history.stats(playerId)).bestFan).toBeNull();
    const audit = (apply = false) => reconcilePlayer(db, playerId, economy, apply);
    await history.save({ ...old, gameId: 'corrupt', mySeat, result: { ...log.result!, deltas: [42, 0, 0, 0] } });
    expect(await audit(true)).toMatchObject({ skipped: 2, due: [], paid: 0 });

    await history.save({ ...old, gameId: 'verified', mySeat });
    const { due } = await audit();
    expect(due).toContain('firstWin');
    const amount = ACHIEVEMENTS.filter((a) => due.includes(a.id)).reduce((sum, a) => sum + a.reward, 0);
    expect(await wallet.balance(playerId)).toBe(20000);
    const failure = vi.spyOn(Wallet.prototype, 'apply').mockRejectedValueOnce(new Error('write failed'));
    try {
      await expect(audit(true)).rejects.toThrow('write failed');
    } finally {
      failure.mockRestore();
    }
    expect(await db.query('SELECT 1 FROM player_achievements WHERE player_id = $1', [playerId])).toEqual([]);
    expect((await audit(true)).paid).toBe(amount);
    expect(await audit(true)).toMatchObject({ due: [], repair: [], paid: 0 });
    expect(await achievements.payDue(playerId)).toEqual([]);
    expect(await wallet.balance(playerId)).toBe(20000 + amount);
    await history.save({ ...old, gameId: 'unpaid', mySeat, stake: { kind: 'public', multiplier: 2 } });
    expect((await audit()).issues).toContain('missingSettlement');
    await wallet.apply(playerId, -99999, 'handSettlement', 'unpaid:' + old.handIndex, { points: -99999, stake: { multiplier: 1 } });
    const mismatch = await audit(true);
    expect(mismatch.issues).toContain('settlementMismatch');
    expect(mismatch.issues).not.toContain('invalidSettlement');
    expect(mismatch.blocked).toBe(true);
    expect((await achievements.status(playerId)).achievements.find((a) => a.id === 'firstWin'))
      .toMatchObject({ claimed: true, backfilled: true, paidAt: expect.any(Number) });
  });

  it('preserves original amounts and blocks ambiguous or contradictory receipts', async () => {
    const server = await startServer();
    const s = server.services;
    const { id } = (await s.accounts.authenticate(await guestLogin(server, 'device-receipts')))!;
    const apply = () => reconcilePlayer(s.db, id, s.economy, true);
    const status = async (key: string) => (await s.achievements.status(id)).achievements.find((a) => a.id === key);
    await s.wallet.apply(id, 123, 'achievementReward', 'qiDui', { achievement: 'qiDui' });
    expect(await status('qiDui')).toMatchObject({ claimed: true, reward: 123 });
    expect(await apply()).toMatchObject({ repair: ['qiDui'], paid: 0 });
    expect(await apply()).toMatchObject({ repair: [], paid: 0 });
    await s.db.query("INSERT INTO player_achievements(player_id, achievement_id, claimed) VALUES ($1, 'firstWin', false), ($1, 'bigWin', true)", [id]);
    expect(await apply()).toMatchObject({ blocked: true, issues: expect.arrayContaining(['claimedWithoutReceipt']), paid: 0 });
    expect(await status('bigWin')).toMatchObject({ claimed: false, needsReview: true });
    await s.wallet.apply(id, 300, 'achievementReward', 'legacy', { achievement: 'firstWin' });
    expect(await status('firstWin')).toMatchObject({ needsReview: true });
    expect(await s.achievements.payDue(id)).toEqual([]);
    await expect(s.achievements.claim(id, 'firstWin')).rejects.toThrow();
    expect((await apply()).issues).toContain('invalidAchievementReceipt');
    expect(await s.wallet.balance(id)).toBe(20423);
  });
});
