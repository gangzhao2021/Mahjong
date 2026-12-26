import type { HandResult } from '@mahjong/engine';
import type { AchievementsStatus, ServerMessage } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import { api, Client, FAST, gameOver, guestLogin, playAsBot, startServer } from './helpers';

describe('achievements and the login reward', () => {
  it('includes later wins in endless river and pays each achievement only once under retries', async () => {
    const server = await startServer();
    const token = await guestLogin(server, 'device-multi-win');
    const { id } = (await server.services.accounts.authenticate(token))!;
    const hand = {
      wins: [
        { seat: 0, selfDraw: false, patterns: [], fan: 1 },
        { seat: 0, selfDraw: true, patterns: ['qingQiDui'], fan: 4 },
        { seat: 1, selfDraw: true, patterns: ['gangShangHua'], fan: 5 },
      ], payments: [],
    } as unknown as HandResult;
    const record = () => server.services.achievements.recordHand(id, 0, hand);
    const rewards = (await Promise.all([record(), record()])).flat();
    expect(rewards.map((r) => r.id).sort()).toEqual(['bigWin', 'firstSelfDraw', 'firstWin', 'qiDui', 'qingYiSe']);
    expect(await server.services.wallet.balance(id)).toBe(23900);
    expect(await record()).toEqual([]);
  });

  it('pays earned achievements automatically and only once', async () => {
    const server = await startServer({ ...FAST, timers: { ...FAST.timers, discardMs: 5_000, claimMs: 5_000, swapMs: 5_000, dingqueMs: 5_000 } });
    const token = await guestLogin(server, 'device-achievements');
    const client = await Client.connect(server);
    const { playerId: id } = await client.helloWithToken(token);
    playAsBot(client);
    client.send({ type: 'startGame', options: { private: { handsPerGame: 2, baseScore: 0 } } });
    await client.next(gameOver);
    // Let the end-of-hand work (memory, achievements, payouts) finish.
    await Promise.all([...server.lobby.settling]);

    // Anything earned during the game was paid without a claim.
    const status = await api<AchievementsStatus>(server, 'GET', '/achievements', undefined, token);
    for (const a of status.body.achievements) if (a.unlockedAt !== null) expect(a.claimed).toBe(true);
    // Nothing earned, nothing to claim; a manual claim only pays what is earned and unpaid, once.
    expect((await api(server, 'POST', '/achievements/claim', { id: 'wins50' }, token)).status).toBe(409);
    await server.services.db.query("INSERT INTO player_achievements (player_id, achievement_id) VALUES ($1, 'qiDui') ON CONFLICT DO NOTHING", [id]);
    const balance = await server.services.wallet.balance(id);
    const claim = () => api<{ amount: number }>(server, 'POST', '/achievements/claim', { id: 'qiDui' }, token);
    const attempts = await Promise.all([claim(), claim()]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(attempts.find((r) => r.status === 200)?.body.amount).toBe(800);
    expect(await server.services.wallet.balance(id)).toBe(balance + 800);
    expect((await api(server, 'POST', '/achievements/claim', { id: 'qiDui' }, token)).status).toBe(409);
    expect((await api(server, 'POST', '/achievements/claim', {}, token)).status).toBe(400);
  });

  it('pays the login reward on the first connection of the day, without a button', async () => {
    const server = await startServer({ ...FAST, autoLoginReward: true });
    const token = await guestLogin(server, 'device-login-reward');
    const first = await Client.connect(server);
    const welcome = await first.helloWithToken(token);
    const reward = await first.next((m): m is Extract<ServerMessage, { type: 'rewards' }> => m.type === 'rewards');
    expect(reward.items).toEqual([{ kind: 'login', id: 'login', amount: expect.any(Number) }]);
    expect(reward.balance).toBe(20000 + reward.items[0].amount);
    expect(welcome.account.reward.claimable).toBe(false);

    // A second connection the same day gets nothing more.
    const second = await Client.connect(server);
    server.services.economy.loginRewards[0] = 42;
    const again = await second.helloWithToken(token);
    expect(again.account.reward.paidToday).toBe(reward.items[0].amount);
    await new Promise((r) => setTimeout(r, 200));
    expect(second.messages.some((m) => m.type === 'rewards')).toBe(false);
  });
});
