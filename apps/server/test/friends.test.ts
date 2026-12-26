import type { FriendRoomInfo, ServerMessage } from '@mahjong/protocol';
import { describe, expect, it, vi } from 'vitest';
import { Client, FAST, gameOver, isTable, playAsBot, startServer, type TableMsg } from './helpers';

type FriendMsg = Extract<ServerMessage, { type: 'friendRoom' }>;
type Rejected = Extract<ServerMessage, { type: 'friendRoomRejected' }>;
const isFriend = (m: ServerMessage): m is FriendMsg => m.type === 'friendRoom';
const isRejected = (m: ServerMessage): m is Rejected => m.type === 'friendRoomRejected';
const roomWith = (n: number) => (m: ServerMessage): m is FriendMsg => isFriend(m) && (m.room?.members.length ?? 0) === n;

const PATIENT = { ...FAST, timers: { ...FAST.timers, discardMs: 5_000, claimMs: 5_000, swapMs: 5_000, dingqueMs: 5_000 } };

describe('friend rooms', () => {
  it('includes the waiting room in the reconnect welcome', async () => {
    const server = await startServer();
    const host = await Client.connect(server);
    await host.hello('device-waiting-host');
    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { room } = await host.next(roomWith(1));
    host.close();
    const resumed = await Client.connect(server);
    const welcome = await resumed.hello('device-waiting-host');
    expect(welcome.friendRoom?.code).toBe(room!.code);
    expect(welcome.inGame).toBe(false);
  });

  it('acknowledges repeated joins and exits and rejects an outdated start roster', async () => {
    const server = await startServer(PATIENT);
    const host = await Client.connect(server);
    const guest = await Client.connect(server);
    const owner = await host.hello('roster-host');
    await guest.hello('roster-guest');
    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { code } = (await host.next(roomWith(1))).room!;
    for (let i = 0; i < 2; i++) {
      guest.send({ type: 'joinFriendRoom', code });
      await guest.next(roomWith(2));
    }
    host.send({ type: 'startFriendRoom', memberIds: [owner.playerId, 'another'] });
    expect((await host.next(isRejected)).reason).toBe('roomChanged');
    for (let i = 0; i < 2; i++) {
      guest.send({ type: 'leaveFriendRoom' });
      expect((await guest.next(isFriend)).room).toBeNull();
    }
  });

  it('keeps the ready deadline and starts when the last holdout disconnects', async () => {
    const server = await startServer({ ...PATIENT, timers: { ...PATIENT.timers, nextHandMs: 30_000 } });
    const host = await Client.connect(server);
    const guest = await Client.connect(server);
    await host.hello('ready-host');
    await guest.hello('ready-guest');
    host.send({ type: 'createFriendRoom', handsPerGame: 2 });
    const { code } = (await host.next(roomWith(1))).room!;
    guest.send({ type: 'joinFriendRoom', code });
    await host.next(roomWith(2));
    for (const client of [host, guest]) {
      playAsBot(client);
      const play = client.onMessage!;
      client.onMessage = (m) => { if (isTable(m) && m.table.view.phase !== 'ended') play(m); };
    }
    host.send({ type: 'startFriendRoom', fillWithAi: false });
    const ended = (await host.next((m): m is TableMsg => isTable(m) && m.table.view.phase === 'ended')).table;
    host.send({ type: 'nextHand' });
    const ready = (await guest.next((m): m is TableMsg => isTable(m) && m.table.seats[0].presence === 'ready')).table;
    expect(ready.timer?.deadline).toBe(ended.timer!.deadline);
    guest.close();
    const next = await host.next((m): m is TableMsg => isTable(m) && m.table.handIndex > ended.handIndex);
    expect(next.table.seats[2].presence).toBe('offline');
    expect(next.table.readyForNextHand).toBe(false);
  });

  it('deals only one table when the host taps start twice', async () => {
    const server = await startServer();
    const host = await Client.connect(server);
    const guest = await Client.connect(server);
    await host.hello('device-double-host');
    await guest.hello('device-double-guest');
    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { room } = await host.next(roomWith(1));
    guest.send({ type: 'joinFriendRoom', code: room!.code });
    await host.next(roomWith(2));
    host.send({ type: 'startFriendRoom', fillWithAi: false });
    host.send({ type: 'startFriendRoom', fillWithAi: false });
    await guest.next(gameOver);
    const ids = guest.messages.filter(isTable).map((m) => m.table.gameId);
    expect(new Set(ids).size).toBe(1);
  });

  it('cancels a pending start when the host leaves during account checks', async () => {
    const server = await startServer();
    const host = await Client.connect(server);
    const guest = await Client.connect(server);
    await host.hello('device-leaving-host');
    await guest.hello('device-staying-guest');
    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { room } = await host.next(roomWith(1));
    guest.send({ type: 'joinFriendRoom', code: room!.code });
    await host.next(roomWith(2));

    const accounts = server.services.accounts;
    const get = accounts.get.bind(accounts);
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => { resume = resolve; });
    const lookup = vi.spyOn(accounts, 'get').mockImplementationOnce(async (id) => {
      await pending;
      return get(id);
    });
    host.send({ type: 'startFriendRoom' });
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
    host.send({ type: 'leaveFriendRoom' });
    expect((await guest.next(roomWith(1))).room!.members[0].isHost).toBe(true);
    resume();

    host.send({ type: 'startGame', options: { private: { baseScore: 0, handsPerGame: 1 } } });
    await host.next(gameOver);
    expect(guest.messages.filter(isTable)).toHaveLength(0);
    guest.send({ type: 'startFriendRoom' });
    expect((await guest.next(isRejected)).reason).toBe('needFriend');
  });

  it('lets a friend join by number and plays a points-only game with both at the table', async () => {
    const server = await startServer(PATIENT);
    const host = await Client.connect(server);
    await host.hello('device-host');
    const friend = await Client.connect(server);
    const guestAccount = await friend.hello('device-friend');

    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const created = (await host.next(roomWith(1))).room as FriendRoomInfo;
    expect(created.code).toMatch(/^\d{6}$/);
    expect(created.members[0]).toMatchObject({ isHost: true, online: true });

    // Starting alone is refused; a wrong number is refused; the right one joins.
    host.send({ type: 'startFriendRoom' });
    expect((await host.next(isRejected)).reason).toBe('needFriend');
    friend.send({ type: 'joinFriendRoom', code: '000000' });
    expect((await friend.next(isRejected)).reason).toBe('notFound');
    friend.send({ type: 'joinFriendRoom', code: created.code });
    const joined = (await host.next(roomWith(2))).room!;
    expect(joined.members.map((m) => m.isHost)).toEqual([true, false]);
    await friend.next(roomWith(2));

    // Only the host can start.
    friend.send({ type: 'startFriendRoom' });
    expect((await friend.next(isRejected)).reason).toBe('notHost');

    playAsBot(host);
    playAsBot(friend);
    host.send({ type: 'startFriendRoom' });
    const hostTable = (await host.next(isTable)) as TableMsg;
    const friendTable = (await friend.next(isTable)) as TableMsg;
    expect(hostTable.table.mySeat).toBe(0);
    expect(friendTable.table.mySeat).toBe(1);
    expect(hostTable.table.stake).toMatchObject({ kind: 'friend', multiplier: 0, inviteCode: created.code });
    expect(hostTable.table.seats.filter((s) => s.isHuman)).toHaveLength(2);
    // Points are counted (base 1) even though no coins move.
    expect(hostTable.table.view.baseScore).toBe(1);
    // Each sees only their own hand.
    expect(friendTable.table.view.players[0].hand).toBeNull();
    expect(friendTable.table.view.players[1].hand).not.toBeNull();

    const [hostEnd, friendEnd] = await Promise.all([host.next(gameOver), friend.next(gameOver)]);
    expect(hostEnd.table.totals).toEqual(friendEnd.table.totals);
    await Promise.all([...server.lobby.settling]);
    // Points only: nobody's coins moved.
    const ids = [...new Set(server.hands.logs.map((l) => l.playerId))];
    expect(ids).toHaveLength(2);
    expect(server.hands.logs.every((l) => l.baseScore === 1)).toBe(true);
    for (const id of ids) {
      const ledger = await server.services.wallet.history(id);
      expect(ledger.filter((e) => e.type === 'handSettlement')).toEqual([]);
    }
    const summaries = await Promise.all([host, friend].map((c) => c.next((m): m is Extract<ServerMessage, { type: 'gameSummary' }> => m.type === 'gameSummary')));
    expect(summaries.map((s) => s.summary.mySeat)).toEqual([0, 1]);
    const [entry] = await server.services.history.list(guestAccount.playerId);
    expect(entry.mySeat).toBe(1);
    expect(await server.services.history.stats(guestAccount.playerId)).toMatchObject({ gamesPlayed: 1, handsPlayed: 1 });
    expect(entry.coins).toBeUndefined();
    expect((await server.services.history.replay(guestAccount.playerId, entry.gameId, entry.handIndex))?.mySeat).toBe(1);
    friend.send({ type: 'leaveGame' });
    await friend.next((m): m is ServerMessage => m.type === 'left');
    const rejoined = await Client.connect(server);
    expect((await rejoined.hello('device-friend')).inGame).toBe(false);
  });

  it('fills empty seats with AIs at the strength the host chose', async () => {
    const server = await startServer(PATIENT);
    const host = await Client.connect(server);
    await host.hello('device-level-host');
    const friend = await Client.connect(server);
    await friend.hello('device-level-friend');

    host.send({ type: 'createFriendRoom', handsPerGame: 1, aiLevel: 'expert' });
    const created = (await host.next(roomWith(1))).room as FriendRoomInfo;
    expect(created.aiLevel).toBe('expert');
    friend.send({ type: 'joinFriendRoom', code: created.code });
    await host.next(roomWith(2));

    host.send({ type: 'startFriendRoom' });
    const table = (await host.next(isTable)) as TableMsg;
    expect(table.table.seats.filter((s) => !s.isHuman && !s.empty).map((s) => s.skill)).toEqual(['expert', 'expert']);
  });

  it('preserves both chat targets without storing friend-room quotes as solo memories', async () => {
    const server = await startServer(PATIENT);
    const record = vi.spyOn(server.services.memory, 'recordQuote');
    const host = await Client.connect(server);
    const friend = await Client.connect(server);
    await host.hello('device-quote-host');
    await friend.hello('device-quote-friend');
    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { code } = (await host.next(roomWith(1))).room!;
    friend.send({ type: 'joinFriendRoom', code });
    await host.next(roomWith(2));
    host.send({ type: 'startFriendRoom' });
    await host.next(isTable);
    await friend.next(isTable);

    const playerLine = (m: ServerMessage): m is Extract<ServerMessage, { type: 'chat' }> => m.type === 'chat' && m.entry.kind === 'player';
    host.send({ type: 'chat', text: '我请你喝龙井', target: 1 });
    expect((await friend.next(playerLine)).entry).toMatchObject({ seat: 0, target: 1 });
    friend.send({ type: 'chat', text: '我请你吃橘子', target: 0 });
    const reply = await host.next((m): m is Extract<ServerMessage, { type: 'chat' }> => playerLine(m) && m.entry.seat === 1);
    expect.soft(reply.entry.target).toBe(0);
    expect(record).not.toHaveBeenCalled();
  });

  it("lets a player report a friend's line and block them, hiding their chat from then on", async () => {
    const server = await startServer(PATIENT);
    const host = await Client.connect(server);
    const hostHello = await host.hello('device-block-host');
    const friend = await Client.connect(server);
    const friendHello = await friend.hello('device-block-friend');
    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { code } = (await host.next(roomWith(1))).room!;
    friend.send({ type: 'joinFriendRoom', code });
    await host.next(roomWith(2));
    host.send({ type: 'startFriendRoom' });
    await host.next(isTable);
    await friend.next(isTable);

    const isChat = (m: ServerMessage): m is Extract<ServerMessage, { type: 'chat' }> => m.type === 'chat' && m.entry.kind === 'player';
    friend.send({ type: 'chat', text: '第一句' });
    const first = (await host.next(isChat)).entry;
    expect(first).toMatchObject({ seat: 1, text: '第一句' });

    host.send({ type: 'reportLine', entryId: first.id });
    expect(await host.next((m): m is ServerMessage => m.type === 'lineReported')).toMatchObject({ entryId: first.id });
    const reports = await server.services.db.query<{ player_id: string; reason: string }>("SELECT player_id, reason FROM moderation_events WHERE kind = 'reportedPlayerLine'");
    expect(reports).toEqual([{ player_id: friendHello.playerId, reason: `reportedBy:${hostHello.playerId}` }]);

    host.send({ type: 'blockPlayer', seat: 1 });
    expect(await host.next((m): m is ServerMessage => m.type === 'playerBlocked')).toMatchObject({ seat: 1 });
    await new Promise((r) => setTimeout(r, 3100)); // chat rate limit
    friend.send({ type: 'chat', text: '第二句' });
    await friend.next((m): m is ServerMessage => isChat(m) && m.entry.text === '第二句');
    await new Promise((r) => setTimeout(r, 300));
    expect(host.messages.some((m) => isChat(m) && m.entry.text === '第二句')).toBe(false);
    expect(await server.services.db.query('SELECT 1 FROM player_blocks WHERE player_id = $1 AND blocked_id = $2', [hostHello.playerId, friendHello.playerId])).toHaveLength(1);
  });

  it('auto-plays a friend who drops out while the others play on', async () => {
    const server = await startServer(PATIENT);
    const host = await Client.connect(server);
    await host.hello('device-host-2');
    const friend = await Client.connect(server);
    await friend.hello('device-friend-2');
    host.send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { code } = (await host.next(roomWith(1))).room!;
    friend.send({ type: 'joinFriendRoom', code });
    await host.next(roomWith(2));

    playAsBot(host);
    host.send({ type: 'startFriendRoom' });
    await friend.next(isTable);
    friend.close();
    const end = await host.next(gameOver);
    expect(end.table.gameOver).toBe(true);
  });

  it('caps a room at four players and hands the host role on when the host leaves', async () => {
    const server = await startServer(PATIENT);
    const clients = await Promise.all([0, 1, 2, 3, 4].map(() => Client.connect(server)));
    await Promise.all(clients.map((c, i) => c.hello(`device-cap-${i}`)));
    clients[0].send({ type: 'createFriendRoom', handsPerGame: 4 });
    const { code } = (await clients[0].next(roomWith(1))).room!;
    for (const [i, c] of clients.slice(1, 4).entries()) {
      c.send({ type: 'joinFriendRoom', code });
      await clients[0].next(roomWith(i + 2));
    }
    clients[4].send({ type: 'joinFriendRoom', code });
    expect((await clients[4].next(isRejected)).reason).toBe('full');

    clients[0].send({ type: 'leaveFriendRoom' });
    const after = (await clients[1].next(roomWith(3))).room!;
    expect(after.members[0].isHost).toBe(true);
  });

  it.each([
    [3, [0, 1, 2]],
    [2, [0, 2]],
  ])('plays %i friends without AI on a two-suit table (两房)', async (n, seats) => {
    const server = await startServer(PATIENT);
    const clients = await Promise.all(Array.from({ length: n }, () => Client.connect(server)));
    await Promise.all(clients.map((c, i) => c.hello(`device-small-${n}-${i}`)));
    clients[0].send({ type: 'createFriendRoom', handsPerGame: 1 });
    const { code } = (await clients[0].next(roomWith(1))).room!;
    for (const [i, c] of clients.slice(1).entries()) {
      c.send({ type: 'joinFriendRoom', code });
      await clients[0].next(roomWith(i + 2));
    }
    for (const c of clients) playAsBot(c);
    clients[0].send({ type: 'startFriendRoom', fillWithAi: false });
    const tables = await Promise.all(clients.map((c) => c.next(isTable)));
    expect(tables.map((t) => t.table.mySeat)).toEqual(seats);
    const t = tables[0].table;
    expect(t.view.ruleSet.suits).toEqual([1, 2]);
    expect(t.view.phase).toBe('play');
    expect(t.seats.filter((s) => s.empty).length).toBe(4 - n);
    expect(t.seats.filter((s) => !s.empty && !s.isHuman)).toEqual([]);
    const ends = await Promise.all(clients.map((c) => c.next(gameOver)));
    const totals = ends[0].table.totals;
    expect(totals.reduce((a, b) => a + b, 0)).toBe(0);
    for (const seat of [0, 1, 2, 3]) if (!seats.includes(seat)) expect(totals[seat]).toBe(0);
  });

  it('serves an invite page that opens the app and shows the number', async () => {
    const server = await startServer(PATIENT);
    const page = await fetch(`${server.http}/join/123456?lang=zh`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('mahjonggame://join/123456');
    expect(html).toContain('123456');
    expect((await fetch(`${server.http}/join/12ab56`)).status).toBe(404);
  });
});
