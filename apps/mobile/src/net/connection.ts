import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '@mahjong/protocol';
import { AppState } from 'react-native';
import { SERVER_WS } from '../config';
import { getLocale } from '../strings';

export type ConnectionStatus = 'connecting' | 'online' | 'offline' | 'syncing';

const DEADLINE = 10000;
const HEARTBEAT = 15000;
const exclusive = new Set<ClientMessage['type']>([
  'action', 'setAutoPlay', 'skipToResults', 'startGame', 'createFriendRoom', 'joinFriendRoom', 'startFriendRoom', 'leaveFriendRoom', 'leaveGame', 'nextHand',
]);

/** One authenticated stream per session. Never replay an intent after losing its response. */
export function openSession(token: string, hooks: {
  status(value: ConnectionStatus): void;
  waiting(value: boolean): void;
  receive(message: ServerMessage): void;
  unauthorized(): void;
  tableKey(): string | null;
}) {
  let current: WebSocket | null = null;
  let disposed = false;
  let background = AppState.currentState === 'background';
  let ready = false;
  let supportsProbes = false;
  let sequence = 0;
  let awaiting: number | null = null;
  let backoff = 1000;
  let backoffRetry = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: ClientMessage | undefined;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;

  function unlock() {
    clearTimeout(pendingTimer);
    if (pending) hooks.waiting(false);
    pending = undefined;
  }

  function reset() {
    clearTimeout(timer);
    unlock();
    ready = false;
    awaiting = null;
    supportsProbes = false;
    backoffRetry = false;
    const old = current;
    current = null;
    old?.close();
  }

  function lost() {
    reset();
    if (disposed) return;
    hooks.status('offline');
    if (!background) {
      backoffRetry = true;
      timer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 8000);
    }
  }

  function write(message: ClientMessage) {
    try {
      if (current?.readyState === WebSocket.OPEN) {
        current.send(JSON.stringify(message));
        return;
      }
    } catch {
      // A network change can close the socket between the state check and send.
    }
    lost();
  }

  function probe(refresh = false) {
    clearTimeout(timer);
    awaiting = ++sequence;
    timer = setTimeout(lost, DEADLINE);
    write({ type: 'probe', id: awaiting, refresh });
  }

  function online() {
    clearTimeout(timer);
    ready = true;
    backoffRetry = false;
    backoff = 1000;
    hooks.status('online');
    if (supportsProbes && !background) timer = setTimeout(probe, HEARTBEAT);
  }

  function connect() {
    if (disposed || background || current) return;
    clearTimeout(timer);
    let ws: WebSocket;
    try {
      ws = new WebSocket(SERVER_WS);
    } catch {
      lost();
      return;
    }
    current = ws;
    timer = setTimeout(lost, DEADLINE);
    ws.onopen = () => {
      if (current === ws) write({ type: 'hello', token, protocol: PROTOCOL_VERSION, locale: getLocale() });
    };
    ws.onerror = ws.onclose = () => {
      if (current === ws) lost();
    };
    let waitingForTable = false;
    let welcomed = false;
    ws.onmessage = (e) => {
      if (current !== ws) return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(e.data));
        if (!msg || typeof msg.type !== 'string') return;
      } catch {
        return;
      }
      if (msg.type === 'error' && msg.code === 'unauthorized') {
        disposed = true;
        reset();
        hooks.unauthorized();
        return;
      }
      if (msg.type === 'welcome') {
        welcomed = true;
        supportsProbes = !!msg.probes;
        waitingForTable = msg.inGame;
        backoffRetry = false;
        hooks.receive(msg);
        if (waitingForTable) hooks.status('syncing');
        else online();
        return;
      }
      if (!welcomed) return;
      if (msg.type === 'probeAck') {
        if (awaiting !== msg.id) return;
        awaiting = null;
        if (!msg.attached && hooks.tableKey()) {
          // Another connection may have taken the seat. Do not fight it by reconnecting.
          unlock();
          hooks.receive({ type: 'left' });
        }
        online();
        return;
      }
      const before = hooks.tableKey();
      hooks.receive(msg);
      if (msg.type === 'table' || msg.type === 'left') {
        const advanced = hooks.tableKey() !== before;
        // Readiness, auto-play and fast-forward can change without a new action version.
        const answered = msg.type === 'table' && (
          (pending?.type === 'nextHand' && msg.table?.readyForNextHand) ||
          (pending?.type === 'setAutoPlay' && msg.table?.autoPlay === pending.on) ||
          (pending?.type === 'skipToResults' && msg.table?.fastForward)
        );
        if (msg.type === 'left' || advanced || answered) unlock();
        if (waitingForTable) {
          waitingForTable = false;
          online();
        }
      } else if (msg.type === 'error' || msg.type === 'startRejected' || msg.type === 'friendRoomRejected' ||
          (msg.type === 'friendRoom' && (
            (pending?.type === 'createFriendRoom' && msg.room) ||
            (pending?.type === 'joinFriendRoom' && msg.room?.code === pending.code) ||
            (pending?.type === 'leaveFriendRoom' && !msg.room)
          ))) {
        unlock();
      }
    };
  }

  const listener = AppState.addEventListener('change', (state) => {
    if (disposed) return;
    if (state === 'background') {
      background = true;
      clearTimeout(timer);
    } else if (state === 'active' && background) {
      background = false;
      if (ready && supportsProbes && current?.readyState === WebSocket.OPEN) {
        ready = false;
        hooks.status(hooks.tableKey() ? 'syncing' : 'connecting');
        probe(true);
      } else {
        reset();
        hooks.status('connecting');
        connect();
      }
    }
  });
  connect();
  return {
    send(message: ClientMessage) {
      if (!ready || background || disposed) return;
      if (exclusive.has(message.type)) {
        if (pending) return;
        pending = message;
        hooks.waiting(true);
        pendingTimer = setTimeout(lost, DEADLINE);
      }
      write(message);
    },
    retry() {
      if (disposed || ready || background || (current && !backoffRetry)) return;
      reset();
      hooks.status('connecting');
      connect();
    },
    dispose() {
      disposed = true;
      listener.remove();
      reset();
    },
  };
}
