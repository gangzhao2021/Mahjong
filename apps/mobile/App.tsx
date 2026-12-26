import { colors } from './src/theme';
import type { GameOptions, ServerInfo } from '@mahjong/protocol';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Btn } from './src/components/ActionBar';
import { Felt, FeltBackground } from './src/components/Felt';
import { Sheet } from './src/components/Sheet';
import { useBackPress } from './src/components/useBackPress';
import { useBreakReminder } from './src/useBreakReminder';
import { TileFan } from './src/components/TileFan';
import { TileGallery } from './src/components/TileGallery';
import { useAudioSession } from './src/audio/sound';
import { api } from './src/net/api';
import { setCrashReportToken } from './src/net/crash';
import { loadToken, saveToken } from './src/net/session';
import { useGame } from './src/net/useGame';
import { nextGameOptions } from './src/game/nextGame';
import { getSettings } from './src/settings';
import { AccountScreen } from './src/screens/AccountScreen';
import { ConsentScreen, loadConsent } from './src/screens/ConsentScreen';
import { GameScreen } from './src/screens/GameScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { RulesScreen } from './src/rules/RulesScreen';
import { usePendingInvite } from './src/net/invite';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { RealNameScreen } from './src/screens/RealNameScreen';
import { loadTutorialProgress, TutorialScreen } from './src/tutorial/TutorialScreen';
import { changeLocale, chinaBuild } from './src/i18n';
import { formatDelta, getLocale, T } from './src/strings';

/** Development only: `?tiles` on web shows every tile face. */
const SHOW_TILE_GALLERY = __DEV__ && typeof window !== 'undefined' && !!window.location?.search?.includes('tiles');

const TOAST_TOP = 10;

/** Shows the latest value of `key` for a few seconds. */
function useToast<V>(value: V | null, key: number | undefined, ms = 3000): V | null {
  const [hiddenKey, setHiddenKey] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (key === undefined) return;
    const t = setTimeout(() => setHiddenKey(key), ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return value !== null && key !== hiddenKey ? value : null;
}

export default function App() {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [storageFailed, setStorageFailed] = useState(false);
  const [retryStorage, setRetryStorage] = useState(0);
  const [localOnly, setLocalOnly] = useState(false);
  const invite = usePendingInvite();
  const [consented, setConsented] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    void loadConsent().then(setConsented);
  }, []);
  useEffect(() => {
    if (!consented) return;
    let live = true;
    void loadToken().then((t) => live && setToken(t), () => live && setStorageFailed(true));
    return () => { live = false; };
  }, [consented, retryStorage]);
  useEffect(() => {
    setCrashReportToken(consented ? token : undefined);
    return () => setCrashReportToken(undefined);
  }, [consented, token]);
  const logout = useCallback(() => {
    if (!token) return;
    invite.clear();
    setToken((current) => current === token ? null : current);
    void saveToken(null, token).catch(() => setStorageFailed(true));
    void api.logout(token).catch((error) => {
      if (error?.status !== 401) setLocalOnly(true);
    });
  }, [token, invite]);
  const onLoggedIn = useCallback(async (t: string) => {
    await saveToken(t);
    setLocalOnly(false);
    setStorageFailed(false);
    setToken(t);
  }, []);
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <Main key={token ? 'signed-in' : 'entry'} token={token} invite={invite} consented={consented}
        storageFailed={storageFailed} localOnly={localOnly}
        retryStorage={() => { setStorageFailed(false); setRetryStorage((n) => n + 1); }}
        onAgree={() => setConsented(true)} logout={logout} onLoggedIn={onLoggedIn} />
    </SafeAreaProvider>
  );
}

// Unmount all account-bound state and pending screen callbacks at sign-out.
function Main({ storageFailed, localOnly, retryStorage, token, consented, invite, onAgree, logout, onLoggedIn }: {
  token: string | null | undefined;
  consented: boolean | undefined;
  invite: ReturnType<typeof usePendingInvite>;
  onAgree(): void;
  logout(): void;
  storageFailed: boolean;
  localOnly: boolean;
  retryStorage(): void;
  onLoggedIn(token: string): Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [accountOpen, setAccountOpen] = useState<false | 'profile' | 'signInMethods'>(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [progress, setProgress] = useState<string[] | null>(null);
  const [configFailed, setConfigFailed] = useState(false);
  const [configAttempt, setConfigAttempt] = useState(0);
  // The China build is Chinese only.
  useEffect(() => {
    if (info?.region === 'china' && getLocale() !== 'zh') changeLocale('zh', false);
  }, [info]);
  useEffect(() => {
    void loadTutorialProgress().then(setProgress);
  }, []);
  const lastOptions = useRef<GameOptions>({ tableId: 'practice' });

  useEffect(() => {
    let live = true;
    let retry: ReturnType<typeof setTimeout>;
    const load = () =>
      api.config().then(
        (c) => live && setInfo(c),
        () => {
          if (!live) return;
          setConfigFailed(true);
          retry = setTimeout(load, 3000);
        },
      );
    void load();
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [configAttempt]);

  const game = useGame(token ?? null, logout);
  // Lock inputs immediately, but avoid flashing a toast on normal round trips.
  const [slowResponse, setSlowResponse] = useState(false);
  useEffect(() => {
    if (!game.waiting) {
      setSlowResponse(false);
      return;
    }
    const timer = setTimeout(() => setSlowResponse(true), 650);
    return () => clearTimeout(timer);
  }, [game.waiting]);
  // An invite link (app or ?room= on the web) joins that friend room once signed in and not mid-game.
  const { joinFriendRoom } = game;
  const canJoin = !game.waiting && !!game.account && game.status === 'online' && !game.table;
  useEffect(() => {
    if (!invite.code || !canJoin) return;
    joinFriendRoom(invite.code);
    invite.clear();
  }, [invite, canJoin, joinFriendRoom]);
  const { setAccount } = game;

  // Back leaves a full-screen page for the lobby; from the lobby itself it leaves the app.
  useBackPress(() => {
    const close = rulesOpen ? setRulesOpen : tutorialOpen ? setTutorialOpen : accountOpen ? setAccountOpen : historyOpen ? setHistoryOpen : null;
    close?.(false);
    return !!close;
  });

  const start = (options: GameOptions) => {
    lastOptions.current = options;
    game.startGame(options);
  };

  // Background music in the lobby, the game and the tutorial.
  const musicOn = tutorialOpen || (!!token && !!game.account);
  useAudioSession(musicOn);

  const errorToast = useToast(game.error ? T.gameErrors[game.error.code] ?? T.gameErrors.badMessage : null, game.error?.at);
  const chatToast = useToast(game.chatRejected ? T.chatRejected[game.chatRejected.reason] : null, game.chatRejected?.at, 2500);
  const startToast = useToast(game.startRejected ? T.startRejected[game.startRejected.reason] : null, game.startRejected?.at, 4000);
  const noticeToast = useToast(game.notice ? T.limitEnding : null, game.notice?.at, 6000);
  const breakDue = useBreakReminder(!!game.table);
  const breakToast = useToast(breakDue ? T.breakReminder(breakDue.hours) : null, breakDue?.at, 8000);
  const friendRejection = game.friendRoomRejected ? T.friend.rejected[game.friendRoomRejected.reason] : null;
  const friendToast = useToast(
    typeof friendRejection === 'function' ? friendRejection(game.friendRoomRejected?.detail ?? '') : friendRejection,
    game.friendRoomRejected?.at,
    3500,
  );
  const rewardToast = useToast(
    game.rewards ? T.achievements.earned(game.rewards.items.map((r) => T.achievements.names[r.id]).join(T.listSeparator), game.rewards.items.reduce((n, r) => n + r.amount, 0)) : null,
    game.rewards?.at,
    4500,
  );

  const offline = (!info && configFailed) || (!!token && !game.account && game.status === 'offline');
  const retry = () => {
    if (!info) {
      setConfigFailed(false);
      setConfigAttempt(attempt => attempt + 1);
    }
    if (game.status === 'offline') game.retryConnection();
  };
  const syncing = game.status === 'syncing';
  let screen: React.ReactNode;
  if (SHOW_TILE_GALLERY) {
    screen = <TileGallery />;
  } else if (rulesOpen) {
    // Static content: readable before signing in and offline.
    screen = <RulesScreen onClose={() => setRulesOpen(false)} />;
  } else if (tutorialOpen) {
    // Runs locally: works offline and before signing in.
    screen = <TutorialScreen done={progress} setDone={setProgress} onExit={() => setTutorialOpen(false)} />;
  } else if (consented === false) {
    // Nothing is collected until the player agrees (PRD Appendix D.7).
    screen = <ConsentScreen onAgree={onAgree} onOpenTutorial={() => setTutorialOpen(true)} global={!chinaBuild && info?.region !== 'china'} />;
  } else if (token === undefined && storageFailed) {
    screen = <Felt><View style={styles.splash}>
      <Text accessibilityRole="alert" style={styles.splashText}>{T.sessionStorageError}</Text>
      <Btn label={T.retry} primary onPress={retryStorage} />
      <Btn label={T.tutorial.offline} onPress={() => setTutorialOpen(true)} />
    </View></Felt>;
  } else if (!info || token === undefined || consented === undefined || (token && (!game.account || (syncing && !game.table && !game.friendRoom)))) {
    screen = (
      <Felt>
        <ScrollView contentContainerStyle={styles.splash}>
          <TileFan width={48} />
          <Text style={styles.splashTitle}>{T.brand}</Text>
          <ActivityIndicator color={colors.highlight} />
          <Text accessibilityLiveRegion="polite" style={styles.splashText}>{offline ? T.offline : syncing ? T.syncing : T.connecting}</Text>
          {consented && offline && <Btn label={T.retry} primary onPress={retry} />}
          {consented && offline && <Btn label={T.tutorial.offline} onPress={() => setTutorialOpen(true)} />}
        </ScrollView>
      </Felt>
    );
  } else if (!token) {
    screen = <LoginScreen warning={storageFailed ? T.logoutStorageError : localOnly ? T.localLogout : null} info={info} onLoggedIn={onLoggedIn} onOpenTutorial={() => setTutorialOpen(true)} />;
  } else if (game.account!.realName.required && !game.account!.realName.verified) {
    screen = <RealNameScreen token={token} onVerified={setAccount} onLogout={logout} />;
  } else if (game.account!.realName.guardianRequired) {
    screen = <RealNameScreen key="guardian" token={token} guardian onVerified={setAccount} onLogout={logout} />;
  } else if (historyOpen && !game.table) {
    screen = <HistoryScreen handsPlayed={game.handsPlayed} token={token} onClose={() => setHistoryOpen(false)} />;
  } else if (game.table) {
    screen = <GameScreen key={game.table.gameId} game={{ ...game, table: game.table }} onNewGame={() => start(nextGameOptions(game.table!, lastOptions.current, getSettings().practiceAiLevel))} />;
  } else {
    screen = (
      <LobbyScreen
        key={game.friendRoom?.code ?? 'lobby'}
        info={info}
        token={token}
        account={game.account!}
        status={game.status}
        waiting={game.waiting}
        onRetry={retry}
        onAccount={setAccount}
        onStart={start}
        onOpenAccount={setAccountOpen}
        onOpenTutorial={() => setTutorialOpen(true)}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenRules={() => setRulesOpen(true)}
        friendRoom={game.friendRoom}
        friend={{ create: game.createFriendRoom, join: game.joinFriendRoom, leave: game.leaveFriendRoom, start: game.startFriendRoom }}
        tutorialDone={progress?.length ?? -1}
      />
    );
  }

  const recovering = !!token && !!game.account && !!(game.table || game.friendRoom) &&
    game.status !== 'online' && !tutorialOpen && !rulesOpen && (!!game.table || (!accountOpen && !historyOpen));
  const toast = (game.waiting && slowResponse && !tutorialOpen ? T.waitingResponse : null) ?? errorToast ?? chatToast ?? startToast ?? friendToast ?? noticeToast ?? breakToast ?? rewardToast ?? (game.leftReason ? T.startRejected[game.leftReason] : null);
  const pending = !!game.pendingResult && !game.table;
  const covered = recovering || pending || !!(info && token && game.account && accountOpen && !game.table);
  return (
    <View style={styles.root}>
      <StatusBar hidden />
      <FeltBackground />
      <View style={{ flex: 1 }} {...(Platform.OS === 'web' && covered ? { inert: true } : {})}
        aria-hidden={covered} pointerEvents={recovering ? 'none' : 'auto'} accessibilityElementsHidden={covered} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}>
        {screen}
      </View>
      {info && token && game.account && accountOpen && !game.table && (
        <View style={StyleSheet.absoluteFill} accessibilityElementsHidden={pending} importantForAccessibility={pending ? 'no-hide-descendants' : 'auto'}>
          <AccountScreen
            initialTab={accountOpen}
            info={info}
            token={token}
            account={game.account}
            onAccount={setAccount}
            onBanter={(level) => {
              game.setBanter(level);
              setAccount({ ...game.account!, banterLevel: level });
            }}
            onLogout={logout}
            onClose={() => setAccountOpen(false)}
          />
        </View>
      )}
      {game.pendingResult && !game.table && (
        <Sheet title={T.gameResult} width={400}>
          <Text>{T.awayResult}</Text>
          {game.pendingResult.seats.filter((s) => !s.empty).map((s) => (
            <Text key={s.seat} style={s.seat === game.pendingResult!.mySeat ? styles.big : undefined}>
              {s.name}{s.seat === game.pendingResult!.mySeat ? T.me : ''} · {formatDelta(game.pendingResult!.totals[s.seat])}
            </Text>
          ))}
          {game.pendingResult.stake.multiplier > 0 && <Text style={styles.big}>{T.gameCoins(game.pendingResult.coinChange)}</Text>}
          <Btn label={T.ok} primary onPress={game.dismissPendingResult} />
        </Sheet>
      )}
      {recovering && <Recovery table={!!game.table} syncing={syncing} offline={game.status === 'offline'}
        retry={retry} tutorial={() => setTutorialOpen(true)} />}
      {toast && !recovering && (
        <View pointerEvents="none" style={{ position: 'absolute', top: TOAST_TOP + insets.top, left: insets.left, right: insets.right }}>
          <View style={styles.toast}>
            <Text accessibilityLiveRegion="polite" style={styles.toastText}>{toast}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

function Recovery({ table, syncing, offline, retry, tutorial }: {
  table: boolean; syncing: boolean; offline: boolean; retry(): void; tutorial(): void;
}) {
  // Block stale controls immediately without flashing a dialog for a fast resume.
  const [visible, setVisible] = useState(!syncing);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 350);
    return () => clearTimeout(timer);
  }, []);
  if (!visible && syncing) return null;
  return (
    <Sheet title={syncing ? T.syncing : T.reconnecting} width={400}>
      <View style={styles.connection}>
        <ActivityIndicator color={colors.ink} />
        <Text accessibilityLiveRegion="polite" style={styles.recoveryText}>{table ? T.recovering : T.recoveringRoom}</Text>
      </View>
      {offline && <Btn primary label={T.retry} onPress={retry} />}
      {!syncing && <Btn label={T.tutorial.offline} onPress={tutorial} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.felt },
  splash: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  splashTitle: { fontSize: 30, fontWeight: '900', color: colors.light },
  splashText: { color: '#d7efdc', textAlign: 'center', paddingHorizontal: 16 },
  big: { fontSize: 22, fontWeight: '800', color: colors.ink },
  toast: {
    alignSelf: 'center',
    gap: 6, alignItems: 'center', backgroundColor: 'rgba(10,32,26,0.96)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    maxWidth: '80%',
  },
  recoveryText: { flexShrink: 1, color: colors.ink, lineHeight: 21 },
  connection: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toastText: { flexShrink: 1, color: '#fff', textAlign: 'center', lineHeight: 20 },
});
