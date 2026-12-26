/** Lobby: coins, daily reward, table selection and private rooms (PRD §10–§13, §24). */
import { colors, size, typography, screenInsets, switchColors, pressed as pressFeedback } from '../theme';
import { BookOpen, ChartColumn, ChevronRight, Coins, House, LockKeyhole, Play, ScrollText, Settings, Trophy, Users } from 'lucide-react-native';
import { AI_LEVELS, type AccountSummary, type AiLevel, type FriendRoomInfo, type GameOptions, type PrivateRules, type ServerInfo, type TableInfo } from '@mahjong/protocol';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { FormInput } from '../components/FormScroll';
import { Btn } from '../components/ActionBar';
import { MuteButton } from '../components/MuteButton';
import { useViewport } from '../components/useViewport';
import { Felt } from '../components/Felt';
import { Choices } from '../components/Choices';
import { AiPicker, RoomOptions } from '../components/RoomOptions';
import { roomBase } from '../game/roomInput';
import { formStyles, Sheet } from '../components/Sheet';
import { SettingsSheet } from './SettingsSheet';
import { updateLobbyPreferences, updateSettings, useSettings } from '../settings';
import { AchievementsSheet } from './AchievementsSheet';
import { FriendRoomEntrySheet, WaitingRoomSheet, type FriendActions } from './FriendRoomSheet';
import { TileFan } from '../components/TileFan';
import type { ConnectionStatus } from '../net/useGame';
import { formatNumber, getLocale, T, tableName } from '../strings';

interface Props {
  info: ServerInfo;
  token: string;
  account: AccountSummary;
  status: ConnectionStatus;
  waiting: boolean;
  onRetry(): void;
  onAccount(account: AccountSummary): void;
  onStart(options: GameOptions): void;
  onOpenAccount(tab: 'profile' | 'signInMethods'): void;
  onOpenTutorial(): void;
  onOpenHistory(): void;
  onOpenRules(): void;
  /** Friend-room waiting room (null when not in one) and its actions. */
  friendRoom: FriendRoomInfo | null;
  friend: FriendActions;
  /** Lessons the player has finished (from local storage). */
  tutorialDone: number;
}

/** Chip colours per stake level (fill, dashed rim, label), so the tables read as a ladder at a glance. */
const TIER: Record<string, { fill: string; rim: string; ink: string }> = {
  practice: { fill: '#257541', rim: colors.subtle, ink: '#fff' },
  low: { fill: '#1669aa', rim: '#bbdefb', ink: '#fff' },
  mid: { fill: '#8e24aa', rim: '#e1bee7', ink: '#fff' },
  high: { fill: '#e0a100', rim: '#ffecb3', ink: '#3e2a00' },
};
const TIER_FALLBACK = { fill: '#607d8b', rim: '#cfd8dc', ink: '#fff' };
const LESSON_COUNT = 6;

export function LobbyScreen({ info, token, account, status, waiting, onRetry, onAccount, onStart, onOpenAccount, onOpenTutorial, onOpenHistory, onOpenRules, friendRoom, friend, tutorialDone }: Props) {
  const [privateOpen, setPrivateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [achievementsOpen, setAchievementsOpen] = useState(false);
  const [friendOpen, setFriendOpen] = useState(false);
  const { width, height, large, short, fontScale } = useViewport();
  const online = status === 'online';
  const limit = account.playLimit;
  const blocked = limit !== null && limit.until === null;
  const compact = width / fontScale < 700 || height < 430;
  // Portrait phones stack the quick start above the tables.
  const portrait = height > width || large;
  const single = large && width / fontScale < 390;
  // Two cards side by side on a phone leave little room for English table names.
  const narrow = portrait ? width < 460 : width < 860;
  const balance = formatNumber(account.balance);
  const rank = T.rank.label(T.rank.tiers[account.rank.tier], account.rank.points);
  const stackProfile = large || (width / fontScale < 420 && (balance.length > 9 || rank.length > 19));
  const tiny = width < 360;
  const shortPortrait = portrait && height < 740;
  const hideChip = large || getLocale() === 'en' && (portrait ? tiny : width < 620);

  // Quick start goes back to the table played last, or the closest cheaper one the player can still afford.
  // It never moves anyone up to higher stakes on its own; new players start at practice.
  const { lobbyByPlayer, practiceAiLevel } = useSettings();
  const { lastTableId, bindReminderSnoozedUntil = 0 } = lobbyByPlayer[account.playerId] ?? {};
  // Guests who keep playing get a quiet reminder to link an account; "not now" hides it for a week.
  const [now] = useState(() => Date.now());
  const remindBind = account.isGuest && account.gamesPlayed >= 2 && bindReminderSnoozedUntil < now;
  const lastIndex = Math.max(0, info.tables.findIndex((t) => t.id === lastTableId));
  const affordable = info.tables.slice(0, lastIndex + 1).filter((t) => account.balance >= t.minCoins);
  const quick = tutorialDone >= 0 && tutorialDone < 2 && !lastTableId ? info.tables[0] : (affordable[affordable.length - 1] ?? info.tables[0]);
  const play = (tableId: string) => {
    updateLobbyPreferences(account.playerId, { lastTableId: tableId });
    // The practice table plays at the strength the player picked on its card; coin tables set their own.
    const free = info.tables.find((t) => t.id === tableId)?.multiplier === 0;
    onStart(free && practiceAiLevel ? { tableId, aiLevel: practiceAiLevel } : { tableId });
  };
  // Tapping the practice card's opponent line cycles 混合 → 新手 → 中等 → 高手.
  const cycleAiLevel = () => {
    const order: (AiLevel | null)[] = [null, ...AI_LEVELS];
    updateSettings({ practiceAiLevel: order[(order.indexOf(practiceAiLevel) + 1) % order.length] });
  };
  const fanTile = Math.round(Math.min(height * 0.15, 72));
  // Cards size to the screen but stop growing on big monitors, so they never turn into empty slabs.
  const cardHeight = Math.round(Math.max(64, Math.min((portrait ? width * 0.4 : height) * 0.17, 128)));
  const chipSize = narrow ? (width < 360 ? 28 : 34) : Math.round(Math.min(cardHeight * 0.62, 60));

  const renderTable = (t: TableInfo) => {
    const affordable = account.balance >= t.minCoins;
    const tier = TIER[t.id] ?? TIER_FALLBACK;
    const cardInfo = !affordable
      ? T.needMore(t.minCoins - account.balance)
      : t.multiplier === 0
        ? T.noCoins
        : `${T.baseScoreN(t.baseScore)} · ${T.minCoinsN(t.minCoins)}`;
    return (
      <View key={t.id} style={[styles.card, single && styles.singleCard, narrow && styles.cardNarrow, t.id === quick.id && styles.recommended, { minHeight: cardHeight }, (!online || waiting || !affordable || blocked) && styles.disabled]}>
        {/* The practice card holds a button of its own and buttons can't nest, so the card's tap target is a sibling behind the content */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${tableName(t)}, ${cardInfo}`}
          disabled={!online || waiting || blocked || !affordable}
          onPress={() => play(t.id)}
          style={({ pressed }) => [styles.cardTap, pressed && styles.cardDown]}
        />
        {t.id === quick.id && !large && (
          <View pointerEvents="none" style={styles.badgeWrap}>
            <Text style={[styles.badge, { backgroundColor: tier.fill, color: tier.ink }]} numberOfLines={large ? undefined : 1}>
              {T.recommended}
            </Text>
          </View>
        )}
        {/* Poker chip carrying the base score; the practice table has none, so it shows the table's initial */}
        {!hideChip && <View
          pointerEvents="none"
          style={[
            styles.stake,
            { width: chipSize, height: chipSize, borderRadius: chipSize / 2, backgroundColor: tier.fill, borderColor: tier.rim },
          ]}
        >
          <Text style={[styles.stakeLabel, { color: tier.ink, fontSize: Math.round(chipSize * 0.32) }]} numberOfLines={large ? undefined : 1}>
            {t.multiplier === 0 ? tableName(t).slice(0, 1) : t.baseScore}
          </Text>
        </View>}
        <View pointerEvents="box-none" style={styles.cardBody}>
          <View pointerEvents="none" style={styles.cardLines}>
            {t.id === quick.id && large && <Text style={styles.short}>{T.recommended}</Text>}
            <Text style={[styles.cardName, narrow && styles.cardNameNarrow]} numberOfLines={large ? undefined : 2} adjustsFontSizeToFit minimumFontScale={0.8}>
              {tableName(t)}
            </Text>
            {affordable && t.multiplier !== 0 ? (
              // Wraps between the two figures when the card is too narrow for both.
              <View style={styles.cardFigures}>
                <Text style={styles.cardInfo}>{T.baseScoreN(t.baseScore)}</Text>
                <Text style={styles.cardInfo}>{T.minCoinsN(t.minCoins)}</Text>
              </View>
            ) : (
              <View style={styles.inline}>
                {!affordable && <LockKeyhole size={14} color={colors.highlight} />}
                <Text style={[styles.cardInfo, !affordable && styles.short]}>{cardInfo}</Text>
              </View>
            )}
            {t.multiplier !== 0 && (
              <Text style={styles.cardAi} numberOfLines={large ? undefined : 2}>
                {T.aiMix[aiMixKind(t.aiSkill)]}
              </Text>
            )}
          </View>
          {t.multiplier === 0 && (
            <Pressable accessibilityRole="button" onPress={cycleAiLevel} hitSlop={6}>
              <Text style={styles.cardAiPick} numberOfLines={large ? undefined : 2}>
                {T.aiPick(practiceAiLevel ? T.aiLevels[practiceAiLevel] : T.aiMixed)}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  };

  const body = (
    <>
    {/* Left: the game's face and the one-tap way in */}
    <View style={[styles.hero, compact && !portrait && styles.heroCompact, !portrait && height < 480 && styles.heroShort, portrait && styles.heroPortrait]}>
      <View style={[styles.brandBlock, shortPortrait && styles.brandInline]}>
        {!large && (!compact || portrait) && !(remindBind && height < 480) && (
          <TileFan width={shortPortrait ? 32 : portrait ? Math.min(72, Math.round(width * 0.12)) : fanTile} />
        )}
        <View style={styles.brandBlock}>
          <Text maxFontSizeMultiplier={1.4} style={styles.brand}>{T.brand}</Text>
          <Text style={[styles.brandSub, getLocale() === 'en' && { letterSpacing: 0.5 }]}>{T.brandSub}</Text>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={!online || waiting || blocked}
        onPress={() => play(quick.id)}
        style={({ pressed }) => [styles.quick, (!online || waiting || blocked) && styles.quickDisabled, pressed && styles.pressed]}
      >
        <View style={styles.inline}>
          <Play size={18} color={colors.ink} fill={colors.ink} />
          <Text style={styles.quickText}>{T.quickStart}</Text>
        </View>
        <Text style={styles.quickSub}>
          {tableName(quick)} · {quick.multiplier === 0 ? T.noCoins : T.baseScoreN(quick.baseScore)}
        </Text>
      </Pressable>
      <View style={styles.chips}>
        <Pressable onPress={onOpenTutorial} style={[styles.chip, tutorialDone === 0 && styles.chipHot]} accessibilityRole="button">
          <BookOpen size={16} color={tutorialDone === 0 ? '#52390d' : colors.light} />
          <Text style={[styles.chipText, tutorialDone === 0 && styles.chipHotText]}>{T.tutorialProgress(Math.max(0, tutorialDone), LESSON_COUNT)}</Text>
        </Pressable>
        <Pressable onPress={onOpenRules} style={styles.chip} accessibilityRole="button">
          <ScrollText size={16} color={colors.light} />
          <Text style={styles.chipText}>{T.rulesPage.entry}</Text>
        </Pressable>
      </View>
    </View>

    {/* Right: every table, filling the space */}
    <View style={[styles.tablesArea, portrait && styles.tablesPortrait]}>
      <Text style={styles.heading}>{T.tables}</Text>
      <View style={styles.grid}>
        {/* Explicit pairs keep native layout from collapsing all cards into one row after a resize. */}
        {info.tables.map((table, i) => i % 2 === 0 && (
          <View key={table.id} style={single ? styles.grid : styles.tableRow}>
            {renderTable(table)}
            {info.tables[i + 1] && renderTable(info.tables[i + 1])}
          </View>
        ))}
      </View>
      {/* Two ways to set up a table yourself: alone with AI, or with friends */}
      <View style={single ? styles.grid : styles.roomRow}>
        <Pressable
          accessibilityRole="button"
          disabled={!online || waiting || blocked}
          onPress={() => setPrivateOpen(true)}
          style={({ pressed }) => [styles.private, single && styles.singleCard, (!online || waiting || blocked) && styles.disabled, pressed && styles.pressed]}
        >
          <View style={styles.privateLines}>
            <View style={styles.inline}><House size={16} color={colors.highlight} /><Text style={styles.privateName}>{T.privateRoom}</Text></View>
            <Text style={styles.privateInfo} numberOfLines={large ? undefined : 3}>
              {T.privateRoomHint}
            </Text>
          </View>
          {!narrow && <ChevronRight size={20} color={colors.highlight} />}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!online || waiting || blocked}
          onPress={() => setFriendOpen(true)}
          style={({ pressed }) => [styles.private, single && styles.singleCard, (!online || waiting || blocked) && styles.disabled, pressed && styles.pressed]}
        >
          <View style={styles.privateLines}>
            <View style={styles.inline}><Users size={16} color={colors.highlight} /><Text style={styles.privateName}>{T.friend.entry}</Text></View>
            <Text style={styles.privateInfo} numberOfLines={large ? undefined : 3}>
              {T.friend.hint}
            </Text>
          </View>
          {!narrow && <ChevronRight size={20} color={colors.highlight} />}
        </Pressable>
      </View>
    </View>
    </>
  );

  const header = (
    <>
      <View style={[styles.top, styles.capped, stackProfile && styles.stacked]}>
        <Pressable style={[styles.profile, tiny && { flexGrow: 1 }, stackProfile && styles.wideProfile]} onPress={() => onOpenAccount('profile')} accessibilityRole="button" accessibilityLabel={[T.account, account.nickname, balance, rank].join(', ')}>
          {!tiny && <Text allowFontScaling={false} style={styles.avatar}>{account.avatar}</Text>}
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.nickname} numberOfLines={large ? undefined : 1}>{account.nickname}</Text>
            <View style={styles.inline}>
              <Coins size={13} color="#ffda75" />
              <Text style={styles.coins}>{balance}</Text>
            </View>
            <Text style={styles.rank}>{rank}</Text>
          </View>
          {width >= 375 && <ChevronRight size={14} color="#bdd8c8" />}
        </Pressable>
        <View style={styles.topButtons}>
          <Btn icon={ChartColumn} iconOnly={compact} label={T.record.entry} onPress={onOpenHistory} />
          <Btn icon={Trophy} iconOnly={compact} label={T.achievements.entry} onPress={() => setAchievementsOpen(true)} />
          <Btn icon={Settings} iconOnly={compact} label={T.settings.entry} onPress={() => setSettingsOpen(true)} />
          <MuteButton compact={compact} />
        </View>
      </View>

      {remindBind && (
        <View style={[styles.bind, styles.capped]}>
          <Text style={styles.bindText}>🔐 {T.bindReminder.text}</Text>
          <Btn label={T.bindReminder.bind} primary onPress={() => onOpenAccount('signInMethods')} />
          <Btn label={T.bindReminder.later} onPress={() => updateLobbyPreferences(account.playerId, { bindReminderSnoozedUntil: Date.now() + 7 * 24 * 3600_000 })} />
        </View>
      )}

      {(limit || !online) && (
        <Text style={styles.limit}>
          {!online ? (status === 'connecting' ? T.connecting : T.offline) : limit!.kind === 'minor' ? T.minorLimit(limit!.until) : T.guestLimit(limit!.until)}
        </Text>
      )}
      {status === 'offline' && !friendOpen && !privateOpen && !friendRoom && <Btn label={T.retry} onPress={onRetry} />}
    </>
  );
  const interrupted = online ? (waiting ? <Text style={formStyles.hint}>{T.loading}</Text> : null) : status === 'offline'
    ? <Btn primary label={T.reconnectNow} onPress={onRetry} />
    : <Text accessibilityLiveRegion="polite" style={formStyles.hint}>{T.reconnecting}</Text>;
  const scrollHeader = stackProfile || short || (remindBind && height < 480);
  const covered = !!friendRoom || friendOpen || settingsOpen || privateOpen || achievementsOpen;
  return (
    <Felt>
      <View style={[styles.scroll, screenInsets(width, height)]} accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}>
        {!scrollHeader && header}
        <ScrollView style={styles.scroll} contentContainerStyle={[styles.capped, styles.scrollBody]}>
          {scrollHeader && header}
          <View style={portrait ? styles.bodyPortrait : styles.body}>{body}</View>
        </ScrollView>
      </View>

      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
      {friendRoom ? (
        <WaitingRoomSheet busy={waiting || !online} room={friendRoom} myId={account.playerId} actions={friend} />
      ) : (
        friendOpen && <FriendRoomEntrySheet interrupted={interrupted} maxHands={info.privateRoom.maxHands} actions={friend} onClose={() => setFriendOpen(false)} />
      )}
      {achievementsOpen && <AchievementsSheet token={token} account={account} onAccount={onAccount} onClose={() => setAchievementsOpen(false)} />}
      {privateOpen && (
        <PrivateRoomSheet
          interrupted={interrupted}
          info={info}
          balance={account.balance}
          onClose={() => setPrivateOpen(false)}
          onCreate={(options) => {
            setPrivateOpen(false);
            onStart(options);
          }}
        />
      )}
    </Felt>
  );
}

const DEFAULT_RULES: PrivateRules = {
  huanSanZhang: true,
  maxFan: 4,
  selfDrawBonus: 'base',
  callTransfer: true,
  jinGouDiao: true,
  jiangDui: true,
  tianDiHu: true,
  haiDi: true,
  gangShangPao: true,
  qiangGang: true,
  xueliu: false,
  yaoJiu: false,
  menQingZhongZhang: false,
  jiaXinWu: false,
};

/** How a table's AI mix plays, in one word for its card (the server-wide mix is 20 / 50 / 30). */
function aiMixKind(skill: TableInfo['aiSkill']): string {
  const w = skill ?? { beginner: 20, intermediate: 50, expert: 30 };
  const total = w.beginner + w.intermediate + w.expert || 1;
  if (w.expert / total >= 0.7) return 'expert';
  if (w.expert / total >= 0.3) return 'strong';
  if (w.beginner / total >= 0.35) return 'mostlyEasy';
  return 'medium';
}

function PrivateRoomSheet({ interrupted, info, balance, onClose, onCreate }: { interrupted: React.ReactNode; info: ServerInfo; balance: number; onClose(): void; onCreate(o: GameOptions): void }) {
  const maxBase = Math.max(0, Math.min(Math.floor(balance * info.privateRoom.maxBaseRatio), info.privateRoom.maxBase));
  const [base, setBase] = useState(String(Math.min(10, maxBase)));
  const [hands, setHands] = useState(Math.min(4, info.privateRoom.maxHands));
  const [rules, setRules] = useState<PrivateRules>(DEFAULT_RULES);
  const { privateAiLevel: aiLevel } = useSettings();
  const baseNum = roomBase(base, maxBase);
  const [expanded, setExpanded] = useState(false);
  const extras = ['yaoJiu', 'menQingZhongZhang', 'jiaXinWu'] as const;
  const toggle = (key: 'huanSanZhang' | 'callTransfer' | 'yaoJiu' | 'menQingZhongZhang' | 'jiaXinWu') => setRules((r) => ({ ...r, [key]: !r[key] }));

  const create = (
    <Btn
      label={T.privateCreate}
      primary
      disabled={baseNum === null}
      onPress={() => {
        if (baseNum !== null) onCreate({ private: { baseScore: baseNum, handsPerGame: hands, rules }, ...(baseNum === 0 && aiLevel ? { aiLevel } : {}) });
      }}
    />
  );
  return (
    <Sheet title={T.privateRoom} onClose={onClose} footer={interrupted ?? create}>
      <View style={styles.baseRow}>
        <Text style={styles.roomTitle}>{T.baseScore}</Text>
        <FormInput selectTextOnFocus returnKeyType="done" style={[formStyles.input, styles.base]} value={base} onChangeText={setBase} keyboardType="number-pad" accessibilityLabel={T.baseScore} />
      </View>
      <Text style={[formStyles.hint, baseNum === null && formStyles.error]}>
        {base.length ? T.maxBaseHint(maxBase) : T.baseRequired}
      </Text>
      {baseNum === 0 && <AiPicker value={aiLevel} onChange={(privateAiLevel) => updateSettings({ privateAiLevel })} />}
      <RoomOptions hands={hands} maxHands={info.privateRoom.maxHands} setHands={setHands} xueliu={rules.xueliu}
        setXueliu={(xueliu) => setRules((r) => ({ ...r, xueliu }))} />
      <Text style={styles.roomTitle}>{T.rules.maxFan}</Text>
      <Choices options={[3, 4, 5, 6]} label={String} value={rules.maxFan} onChange={(maxFan) => setRules((r) => ({ ...r, maxFan }))} />
      <RuleSwitch label={T.rules.huanSanZhang} value={rules.huanSanZhang} onChange={() => toggle('huanSanZhang')} />
      <RuleSwitch label={T.rules.callTransfer} value={rules.callTransfer} onChange={() => toggle('callTransfer')} />
      <RuleSwitch
        label={T.rules.selfDrawFan}
        value={rules.selfDrawBonus === 'fan'}
        onChange={() => setRules((r) => ({ ...r, selfDrawBonus: r.selfDrawBonus === 'fan' ? 'base' : 'fan' }))}
      />
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.extraRules}>
        <Text style={styles.roomTitle}>{T.extraRules} · {extras.filter((key) => rules[key]).length} / {extras.length}</Text>
        <ChevronRight color={colors.ink} size={18} style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }} />
      </Pressable>
      {expanded && extras.map((key) => (
        <RuleSwitch key={key} label={T.rules[key]} value={!!rules[key]} onChange={() => toggle(key)} />
      ))}
    </Sheet>
  );
}

function RuleSwitch({ label, value, onChange }: { label: string; value: boolean; onChange(): void }) {
  return (
    <View style={formStyles.switchRow}>
      <Pressable accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={onChange} style={styles.ruleLabel}>
        <Text style={formStyles.label}>{label}</Text>
      </Pressable>
      <Switch {...switchColors} accessibilityLabel={label} value={value} onValueChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  wideProfile: { maxWidth: '100%', flexGrow: 0 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  topButtons: { flexDirection: 'row', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
    backgroundColor: colors.pine,
    borderRadius: 14,
    paddingVertical: 6,
    paddingHorizontal: 7,
    maxWidth: 260,
  },
  avatar: { fontSize: 23, width: 34, lineHeight: 34, textAlign: 'center', borderRadius: 17, overflow: 'hidden', backgroundColor: '#f8eed3' },
  nickname: { color: '#fff', fontWeight: '800', fontSize: 15 },
  coins: { flexShrink: 1, color: colors.highlight, fontWeight: '800', fontVariant: ['tabular-nums'] },
  rank: { color: colors.subtle, fontSize: 12, fontWeight: '800' },
  limit: { color: '#ffcc80', fontSize: 13, alignSelf: 'center' },
  bind: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderRadius: 12,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  bindText: { flex: 1, minWidth: 180, color: colors.subtle, fontSize: 13 },
  capped: { width: '100%', maxWidth: 1180, alignSelf: 'center' },
  body: { flexGrow: 1, flexDirection: 'row', gap: 16 },
  hero: { width: '40%', alignItems: 'center', justifyContent: 'center', gap: 6 },
  heroCompact: { flex: 0.75 },
  // A short landscape screen scrolls when the table cards run tall: centring would push Quick start below the fold.
  heroShort: { justifyContent: 'flex-start' },
  scroll: { flex: 1 },
  scrollBody: { flexGrow: 1, gap: 10 },
  bodyPortrait: { flexDirection: 'column', gap: 16, paddingBottom: 16 },
  heroPortrait: { width: '100%', paddingTop: 4 },
  tablesPortrait: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', justifyContent: 'flex-start' },
  brandBlock: { alignItems: 'center', gap: 6 },
  brandInline: { flexDirection: 'row', gap: 16, flexWrap: 'wrap', justifyContent: 'center' },
  brand: {
    color: colors.light,
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: 2,
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 2 },
  },
  brandSub: { color: colors.gold, fontSize: 15, fontWeight: '800', letterSpacing: 6, marginTop: -4, textAlign: 'center' },
  quick: {
    marginTop: 6,
    backgroundColor: colors.gold,
    borderRadius: size.panelRadius,
    paddingVertical: 10,
    paddingHorizontal: 26,
    alignItems: 'center',
    borderBottomWidth: 4,
    borderBottomColor: '#c79100',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  quickDisabled: { backgroundColor: colors.disabled, borderBottomColor: '#a8b9ad' },
  quickText: { flexShrink: 1, textAlign: 'center', ...typography.title, color: colors.ink },
  quickSub: { color: colors.body, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 4 },
  chip: { flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 38, backgroundColor: 'rgba(0,0,0,0.28)', borderRadius: 12, paddingVertical: 4, paddingHorizontal: 10 },
  chipHot: { backgroundColor: '#fff0c7' },
  chipText: { flexShrink: 1, textAlign: 'center', color: colors.subtle, fontSize: 12, fontWeight: '700' },
  chipHotText: { color: '#5d4100' },
  tablesArea: { flex: 1, gap: 8, minHeight: 0, justifyContent: 'center' },
  heading: { color: colors.subtle, fontSize: 14, fontWeight: '800' },
  grid: { gap: 10 },
  singleCard: { flex: 0, flexBasis: 'auto' },
  tableRow: { flexDirection: 'row', gap: 10 },
  card: {
    flex: 1,
    borderRadius: 14,
    backgroundColor: '#154936',
    borderWidth: 1.5,
    borderColor: 'rgba(129,199,132,0.55)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
  },
  cardNarrow: { gap: 6, paddingHorizontal: 7 },
  recommended: { borderColor: '#f1cb72', backgroundColor: '#205840' },
  cardDown: { backgroundColor: 'rgba(255, 223, 127, 0.16)' },
  cardTap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 14 },
  stake: { borderWidth: 4, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  stakeLabel: { fontWeight: '900', fontVariant: ['tabular-nums'] },
  cardBody: { flex: 1, minWidth: 0, paddingVertical: 8, justifyContent: 'center', gap: 3 },
  cardLines: { gap: 3 },
  cardName: { fontSize: 17, fontWeight: '900', color: colors.light },
  cardNameNarrow: { fontSize: 14 },
  badgeWrap: { position: 'absolute', top: -8, right: 10 },
  badge: { fontSize: 11, fontWeight: '800', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8, overflow: 'hidden' },
  cardFigures: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  cardInfo: { fontSize: 12, color: '#e3f0e5', fontWeight: '700' },
  cardAi: { fontSize: 12, color: colors.subtle, marginTop: 2 },
  cardAiPick: { fontSize: 12, color: colors.highlight, fontWeight: '800', marginTop: 2 },
  roomRow: { flexDirection: 'row', gap: 10 },
  private: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 10,
    backgroundColor: '#154936',
    borderWidth: 1.5,
    borderColor: 'rgba(255,213,79,0.55)',
  },
  privateName: { flexShrink: 1, fontSize: 15, fontWeight: '900', color: colors.highlight },
  privateLines: { flex: 1, gap: 2 },
  privateInfo: { fontSize: 12, lineHeight: 16, color: colors.subtle },
  disabled: { backgroundColor: '#344e44', borderColor: '#82948b' },
  pressed: pressFeedback,
  short: { color: colors.highlight, flexShrink: 1 },
  baseRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  base: { minWidth: 96, width: 132, textAlign: 'center', fontSize: 17, fontWeight: '800', color: colors.ink },
  roomTitle: { flexGrow: 1, color: colors.ink, fontWeight: '800' },
  extraRules: { flexDirection: 'row', minHeight: 44, paddingHorizontal: 10, backgroundColor: colors.soft, borderRadius: 10, alignItems: 'center' },
  ruleLabel: { flex: 1, justifyContent: 'center', minHeight: 38 },
});
