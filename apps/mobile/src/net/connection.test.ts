import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientMessage } from '@mahjong/protocol';
import { openSession } from './connection';

let change: (state: string) => void;
vi.mock('react-native', () => ({ AppState: {
  currentState: 'active',
  addEventListener: (_: string, fn: typeof change) => {
    change = fn;
    return { remove: vi.fn() };
  },
} }));
vi.mock('../config', () => ({ SERVER_WS: 'ws://localhost' }));
vi.mock('../strings', () => ({ getLocale: () => 'zh' }));

const sockets: Socket[] = [];
class Socket {
  static OPEN = 1;
  readyState = 1;
  sent: ClientMessage[] = [];
  constructor() { sockets.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close = vi.fn(() => this.onclose());
  onopen = () => {};
  onclose = () => {};
  onerror = () => {};
  onmessage = (_event: { data: string }) => {};
  receive(message: unknown) { this.onmessage({ data: JSON.stringify(message) }); }
}

const welcome = { type: 'welcome', probes: true, inGame: true };
const action = { type: 'action', version: 1, action: { type: 'pass' } } as const;
let key: string | null;
const hooks = {
  status: vi.fn(), waiting: vi.fn(), unauthorized: vi.fn(),
  tableKey: () => key,
  receive: vi.fn((msg: { type: string; key?: string }) => {
    if (msg.type === 'table') key = msg.key ?? 'one';
  }),
};
let session: ReturnType<typeof openSession>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  sockets.length = 0;
  key = null;
  session = openSession('token', hooks);
});
afterEach(() => {
  session.dispose();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('bounds the handshake and snapshot waits and ignores obsolete sockets', () => {
  const first = sockets[0];
  first.onopen();
  session.send(action);
  expect(first.sent.map(m => m.type)).toEqual(['hello']);
  vi.advanceTimersByTime(11000);
  const second = sockets[1];
  first.onclose();
  first.receive({ type: 'error', code: 'unauthorized' });
  expect(hooks.unauthorized).not.toHaveBeenCalled();
  second.receive(welcome);
  expect(hooks.status).toHaveBeenLastCalledWith('syncing');
  session.send(action);
  expect(second.sent).toEqual([]);
  vi.advanceTimersByTime(10000);
  expect(second.close).toHaveBeenCalledOnce();
  session.retry();
  session.retry();
  expect(sockets).toHaveLength(3);
});

it('waits for the foreground snapshot and matching acknowledgement before allowing input', () => {
  const ws = sockets[0];
  ws.receive(welcome);
  ws.receive({ type: 'table' });
  change('background');
  vi.advanceTimersByTime(60000);
  session.send(action);
  expect(ws.sent).toEqual([]);
  change('active');
  change('active');
  expect(ws.sent).toEqual([{ type: 'probe', id: 1, refresh: true }]);
  ws.receive({ type: 'probeAck', id: 0, attached: true });
  ws.receive({ type: 'table', key: 'two' });
  session.send(action);
  expect(ws.sent).toHaveLength(1);
  ws.receive({ type: 'probeAck', id: 1, attached: true });
  session.send(action);
  expect(ws.sent).toHaveLength(2);
  expect(hooks.status).toHaveBeenLastCalledWith('online');
});

it('detects a half-open connection even without a close event', () => {
  sockets[0].receive({ ...welcome, inGame: false });
  vi.advanceTimersByTime(15000);
  expect(sockets[0].sent[0].type).toBe('probe');
  vi.advanceTimersByTime(11000);
  expect(sockets).toHaveLength(2);
  expect(sockets[0].close).toHaveBeenCalledOnce();
});

it('locks duplicate moves through same-version updates, releases on rejection and never replays', () => {
  const ws = sockets[0];
  ws.receive(welcome);
  ws.receive({ type: 'table' });
  session.send(action);
  ws.receive({ type: 'table' });
  session.send(action);
  expect(ws.sent).toEqual([action]);
  expect(hooks.waiting).toHaveBeenLastCalledWith(true);
  ws.receive({ type: 'error', code: 'illegalAction' });
  expect(hooks.waiting).toHaveBeenLastCalledWith(false);
  session.send(action);
  expect(ws.sent).toHaveLength(2);
  ws.receive({ type: 'table', key: 'two' });
  session.send({ type: 'nextHand' });
  session.send({ type: 'nextHand' });
  expect(ws.sent).toHaveLength(3);
  vi.advanceTimersByTime(11000);
  sockets[1].receive(welcome);
  sockets[1].receive({ type: 'table' });
  expect(sockets[1].sent).toEqual([]);
});

it('defers background retries, handles send failures and works with older servers', () => {
  const ws = sockets[0];
  ws.receive({ type: 'welcome', inGame: false });
  vi.advanceTimersByTime(30000);
  expect(ws.sent).toEqual([]);
  ws.send = () => { throw new Error('closed'); };
  session.send({ type: 'startGame' });
  change('background');
  vi.advanceTimersByTime(30000);
  expect(sockets).toHaveLength(1);
  change('active');
  expect(sockets).toHaveLength(2);
  sockets[1].receive({ type: 'error', code: 'unauthorized' });
  expect(hooks.unauthorized).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(30000);
  expect(sockets).toHaveLength(2);
});


it('retires the previous table when the seat has moved to another connection', () => {
  const ws = sockets[0];
  ws.receive(welcome);
  ws.receive({ type: 'table' });
  vi.advanceTimersByTime(15000);
  ws.receive({ type: 'probeAck', id: 1, attached: false });
  expect(hooks.receive).toHaveBeenLastCalledWith({ type: 'left' });
  expect(sockets).toHaveLength(1);
});

it('keeps next hand locked until the server confirms readiness or advances', () => {
  const ws = sockets[0];
  ws.receive(welcome);
  ws.receive({ type: 'table' });
  session.send({ type: 'nextHand' });
  ws.receive({ type: 'table', table: { readyForNextHand: false } });
  session.send({ type: 'nextHand' });
  expect(ws.sent).toHaveLength(1);
  ws.receive({ type: 'table', table: { readyForNextHand: true } });
  session.send({ type: 'leaveGame' });
  expect(ws.sent).toEqual([{ type: 'nextHand' }, { type: 'leaveGame' }]);
});

it('locks auto-play and fast-forward until a matching snapshot even at the same version', () => {
  const ws = sockets[0];
  ws.receive(welcome);
  ws.receive({ type: 'table' });
  const auto = { type: 'setAutoPlay', on: true } as const;
  session.send(auto);
  expect(hooks.waiting).toHaveBeenLastCalledWith(true);
  ws.receive({ type: 'table', table: { autoPlay: false } });
  session.send(action);
  session.send(auto);
  expect(ws.sent).toEqual([auto]);
  ws.receive({ type: 'table', table: { autoPlay: true } });
  expect(hooks.waiting).toHaveBeenLastCalledWith(false);
  session.send({ type: 'skipToResults' });
  session.send({ type: 'skipToResults' });
  expect(ws.sent).toHaveLength(2);
  ws.receive({ type: 'table', table: { fastForward: true } });
  expect(hooks.waiting).toHaveBeenLastCalledWith(false);
});

it('keeps a join locked across the old room exit and ignores duplicate taps', () => {
  const socket = sockets[0];
  socket.onopen();
  socket.receive({ ...welcome, inGame: false });
  const join = { type: 'joinFriendRoom', code: '123456' } as const;
  session.send(join);
  socket.receive({ type: 'friendRoom', room: null });
  session.send(join);
  expect(socket.sent.filter((m) => m.type === join.type)).toHaveLength(1);
  socket.receive({ type: 'friendRoom', room: { code: join.code } });
  expect(hooks.waiting).toHaveBeenLastCalledWith(false);
});
