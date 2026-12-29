import { afterEach, expect, it, vi } from 'vitest';
import type { GameState } from './useGame';

// Exercise one connection effect with a controllable socket and explicit cleanup.
let state: GameState;
let cleanup: () => void;
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => {
    const dispose = effect();
    if (dispose) cleanup = dispose;
  },
  useState: (initial: () => GameState) => {
    state = initial();
    return [state, (next: GameState | ((s: GameState) => GameState)) => {
      state = typeof next === 'function' ? next(state) : next;
    }];
  },
}));
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: vi.fn() }) } }));
vi.mock('../config', () => ({ SERVER_WS: 'ws://localhost' }));
vi.mock('../strings', () => ({ getLocale: () => 'zh' }));

const { useGame } = await import('./useGame');

afterEach(() => vi.unstubAllGlobals());

it('clears stale waiting rooms on welcome and ignores late messages after logout', () => {
  const socket = { close: vi.fn(), onmessage: (_event: { data: string }) => {} };
  vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
  const receive = (message: unknown) => socket.onmessage({ data: JSON.stringify(message) });
  const unauthorized = vi.fn();
  useGame('test-session', unauthorized);
  const welcome = { type: 'welcome', playerId: 'one', account: { playerId: 'one' }, inGame: false };
  receive(welcome);
  receive({ type: 'error', code: 'illegalAction', message: 'Internal details' });
  expect(state.error).toEqual({ code: 'illegalAction', at: expect.any(Number) });
  receive({ type: 'friendRoom', room: { code: '123456' } });
  expect(state.friendRoom?.code).toBe('123456');
  receive(welcome);
  expect(state.friendRoom).toBeNull();

  receive({ type: 'pendingResult', summary: { gameId: 'previous' } });
  expect(state.pendingResult).toBeTruthy();
  cleanup();
  receive(welcome);
  receive({ type: 'error', code: 'unauthorized' });
  expect(socket.close).toHaveBeenCalledOnce();
  expect(state).toMatchObject({ account: null, playerId: null, pendingResult: null, status: 'connecting' });
  expect(unauthorized).not.toHaveBeenCalled();
});


it('does not roll back the hand or carry old events across hands', () => {
  const socket = { close: vi.fn(), onmessage: (_event: { data: string }) => {} };
  vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
  const receive = (message: unknown) => socket.onmessage({ data: JSON.stringify(message) });
  useGame('test-session', vi.fn());
  receive({ type: 'welcome', inGame: true });
  expect(state.status).toBe('syncing');
  const table = (handIndex: number, version: number) => receive({
    type: 'table', events: [{ type: 'draw' }],
    table: { gameId: 'test', handIndex, view: { version }, chat: [], deal: {} },
  });
  table(1, 4);
  table(1, 2);
  expect(state.status).toBe('online');
  expect(state.table?.view.version).toBe(4);
  table(2, 0);
  table(1, 5);
  expect(state.table?.handIndex).toBe(2);
  expect(state.events).toHaveLength(1);
  const change = { amount: 20, requested: 20, handIndex: 2, gameTotal: 40 };
  receive({ type: 'wallet', change });
  expect(state.lastWallet).toMatchObject({ gameId: 'test', amount: 20 });
  receive({ type: 'wallet', change: { ...change, gameId: 'previous', amount: 100 } });
  expect(state.lastWallet).toMatchObject({ gameId: 'test', amount: 20 });
  cleanup();
});

it('orders wallet and rank revisions independently even across slow HTTP responses', () => {
  const socket = { close: vi.fn(), onmessage: (_event: { data: string }) => {} };
  vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
  const receive = (message: unknown) => socket.onmessage({ data: JSON.stringify(message) });
  const game = useGame('test-session', vi.fn());
  const account = { playerId: 'one', ledgerId: 1, rankVersion: 1, rank: { points: 100 }, balance: 1000, gamesPlayed: 1 };
  receive({ type: 'welcome', playerId: 'one', account, inGame: false });
  receive({ type: 'wallet', ledgerId: 3, balance: 900 });
  receive({ type: 'rewards', ledgerId: 2, balance: 1300, items: [] });
  receive({ type: 'rank', rankVersion: 2, result: { after: { points: 75 } } });
  receive({ type: 'rank', rankVersion: 1, result: { after: { points: 100 } } });
  receive({ type: 'progress', handsPlayed: 8, gamesPlayed: 2 });
  game.setAccount({ ...account, nickname: 'updated' } as NonNullable<GameState['account']>);
  expect(state.account).toMatchObject({ nickname: 'updated', balance: 900, rank: { points: 75 }, gamesPlayed: 2 });
  expect(state.handsPlayed).toBe(8);
  cleanup();
});

it('ignores late account responses and keeps new bindings across stale guest snapshots', () => {
  const socket = { close: vi.fn(), onmessage: (_event: { data: string }) => {} };
  vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
  const receive = (message: unknown) => socket.onmessage({ data: JSON.stringify(message) });
  const game = useGame('new-session', vi.fn());
  const guest = { playerId: 'new', balance: 300, ledgerId: 1, providers: ['guest'], isGuest: true, gamesPlayed: 0 };
  receive({ type: 'welcome', playerId: 'new', account: guest, inGame: false });
  const other = { ...guest, playerId: 'old', balance: 9000, ledgerId: 999 } as NonNullable<GameState['account']>;
  game.setAccount(other);
  receive({ type: 'accountSync', account: other });
  expect(state.account).toEqual(guest);
  receive({ type: 'accountSync', account: { ...guest, providers: ['guest', 'apple'], isGuest: false, balance: 400, ledgerId: 2 } });
  game.setAccount(guest as NonNullable<GameState['account']>);
  expect(state.account).toMatchObject({ isGuest: false, providers: ['guest', 'apple'], balance: 400 });
  cleanup();
  game.setAccount(guest as NonNullable<GameState['account']>);
  expect(state.account).toBeNull();
});

it('bounds deal history by game and preserves the first commitment through reconnect and reveal', () => {
  const socket = { close: vi.fn(), onmessage: (_event: { data: string }) => {} };
  vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
  const receive = (message: unknown) => socket.onmessage({ data: JSON.stringify(message) });
  useGame('test-session', vi.fn());
  const table = (gameId: string, handIndex: number, commitment: string, seed: string | null = null) =>
    receive({ type: 'table', events: [], table: { gameId, handIndex, view: { version: 1 }, chat: [], deal: { commitment, seed } } });
  receive({ type: 'welcome', inGame: false });
  for (let game = 1; game <= 100; game++) {
    for (let hand = 0; hand < 4; hand++) table(String(game), hand, 'first');
  }
  expect(Object.keys(state.commitments)).toHaveLength(4);
  receive({ type: 'welcome', inGame: true });
  table('100', 3, 'changed');
  table('100', 3, 'changed', 'revealed');
  expect(state.commitments['100:3']).toBe('first');
  table('101', 0, 'late', 'revealed');
  expect(state.commitments).toEqual({});
  table('101', 1, 'next');
  receive({ type: 'left' });
  expect(state.commitments).toEqual({});
  cleanup();
});
