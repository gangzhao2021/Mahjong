import { expect, it } from 'vitest';
import { ChatGuard } from '../src/chatGuard';
import { loadDialogueConfig } from '../src/dialogueConfig';
import { Client, guestLogin, startServer } from './helpers';

it('releases session state only after the last socket closes, including a kick', async () => {
  const server = await startServer();
  const lobby = server.lobby;
  const token = await guestLogin(server, 'cleanup-device');
  const first = await Client.connect(server);
  const { playerId } = await first.helloWithToken(token, 'en');
  const second = await Client.connect(server);
  await second.helloWithToken(token, 'en');
  first.close();
  await expect.poll(() => lobby['sockets'].get(playerId)?.size).toBe(1);
  expect(lobby['languages'].get(playerId)).toBe('en');
  second.close();
  await expect.poll(() => lobby.stats.players).toBe(0);
  expect(lobby['sockets'].size).toBe(0);
  expect(lobby['languages'].size).toBe(0);

  const next = await Client.connect(server);
  await next.helloWithToken(token);
  lobby.kick(playerId);
  expect(lobby['sockets'].size).toBe(0);
  expect(lobby['languages'].size).toBe(0);
});

it('reclaims expired chat state without resetting recent messages, violations or suspensions', () => {
  let now = 0;
  const guard = new ChatGuard({ ...loadDialogueConfig('global').chat, violationsBeforeSuspension: 2,
    violationWindowMs: 120_000, suspensionMs: 180_000 }, () => now);
  guard.admit('idle');
  guard.violation('warned');
  guard.restore('muted', 180_000);
  now = 59_999;
  guard.admit('active');
  now = 60_000;
  expect(guard.admit('active')).toBe('rateLimited');
  expect(guard['players'].has('idle')).toBe(false);
  expect(guard.violation('warned')).toBe(240_000);
  expect(guard.admit('muted')).toBe('suspended');
  now = 240_000;
  guard.admit('new');
  expect([...guard['players'].keys()]).toEqual(['new']);
});
