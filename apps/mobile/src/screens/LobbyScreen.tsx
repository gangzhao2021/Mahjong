/** Lobby: coins, daily reward, table selection and private rooms (PRD §10–§13, §24). */
import { BookOpen, ChartColumn, ChevronRight, Coins, House, Play, ScrollText, Settings, Trophy, Users } from 'lucide-react-native';
import { AI_LEVELS, type AccountSummary, type AiLevel, type FriendRoomInfo, type GameOptions, type PrivateRules, type ServerInfo, type TableInfo } from '@mahjong/protocol';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { MuteButton } from '../components/MuteButton';
import { Felt } from '../components/Felt';
import { Choices } from '../components/Choices';
import { AiPicker, RoomOptions } from '../components/RoomOptions';
import { roomBase } from '../game/roomInput';
import { formStyles, Sheet } from '../components/Sheet';
import { SettingsSheet } from './SettingsSheet';
import { updateSettings, useSettings } from '../settings';
import { AchievementsSheet } from './AchievementsSheet';
import { FriendRoomEntrySheet, WaitingRoomSheet, type FriendActions } from './FriendRoomSheet';
import { TileFan } from '../components/TileFan';
import type { ConnectionStatus } from '../net/useGame';
import { getLocale, T, tableName } from '../strings';

interface Props {
  info: ServerInfo;
  token: string;
  account: AccountSummary;
  status: ConnectionStatus;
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
  practice: { fill: '#43a047', rim: '#c8e6c9', ink: '#fff' },
  low: { fill: '#1e88e5', rim: '#bbdefb', ink: '#fff' },
  mid: { fill: '#8e24aa', rim: '#e1bee7', ink: '#fff' },
  high: { fill: '#e0a100', rim: '#ffecb3', ink: '#3e2a00' },
};
const TIER_FALLBACK = { fill: '#607d8b', rim: '#cfd8dc', ink: '#fff' };
const LESSON_COUNT = 6;

export function LobbyScreen({ info, token, account, status, onAccount, onStart, onOpenAccount, onOpenTutorial, onOpenHistory, onOpenRules, friendRoom, friend, tutorialDone }: Props) {
  const [privateOpen, setPrivateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [achievementsOpen, setAchievementsOpen] = useState(false);
  const [friendOpen, setFriendOpen] = useState(false);
  const [pressedTable, setPressedTable] = useState<string | null>(null);
  const { width, height } = useWindowDimensions();
  const online = status === 'online';
  const limit = account.playLimit;
  const blocked = limit !== null && limit.until === null;
  const compact = width < 700;
  // Portrait phones stack the quick start above the tables.
  const portrait = height > width;
  // Two cards side by side on a phone leave little room for English table names.
  const narrow = portrait ? width < 460 : width < 860;
  const tiny = width < 360;
  const hideChip = getLocale() === 'en' && (portrait ? tiny : width < 620);

  // Quick start goes back to the table played last, or the closest cheaper one the player can still afford.
  // It never moves anyone up to higher stakes on its own; new players start at practice.
  const { lastTableId, bindReminderSnoozedUntil, practiceAiLevel } = useSettings();
  // Guests who keep playing get a quiet reminder to link an account; "not now" hides it for a week.
  const [now] = useState(() => Date.now());
  const remindBind = account.isGuest && account.gamesPlayed >= 2 && bindReminderSnoozedUntil < now;
  const lastIndex = Math.max(0, info.tables.findIndex((t) => t.id === lastTableId));
  const affordable = info.tables.slice(0, lastIndex + 1).filter((t) => account.balance >= t.minCoins);
  const quick = tutorialDone >= 0 && tutorialDone < 2 && !lastTableId ? info.tables[0] : (affordable[affordable.length - 1] ?? info.tables[0]);
  const play = (tableId: string) => {
    updateSettings({ lastTableId: tableId });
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
      ? `🔒 ${T.needMore(t.minCoins - account.balance)}`
      : t.multiplier === 0
        ? T.noCoins
        : `${T.baseScoreN(t.baseScore)} · ${T.minCoinsN(t.minCoins)}`;
    return (
      <View key={t.id} style={[styles.card, narrow && styles.cardNarrow, t.id === quick.id && styles.recommended, { minHeight: cardHeight }, (!affordable || blocked) && styles.disabled, pressedTable === t.id && styles.pressed]}>
        {/* The practice card holds a button of its own and buttons can't nest, so the card's tap target is a sibling behind the content */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${tableName(t)}, ${cardInfo}`}
          disabled={!online || blocked || !affordable}
          onPress={() => play(t.id)}
          onPressIn={() => setPressedTable(t.id)}
          onPressOut={() => setPressedTable(null)}
          style={styles.cardTap}
        />
        {t.id === quick.id && (
          <View pointerEvents="none" style={styles.badgeWrap}>
            <Text style={[styles.badge, { backgroundColor: tier.fill, color: tier.ink }]} numberOfLines={1}>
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
          <Text style={[styles.stakeLabel, { color: tier.ink, fontSize: Math.round(chipSize * 0.32) }]} numberOfLines={1}>
            {t.multiplier === 0 ? tableName(t).slice(0, 1) : t.baseScore}
          </Text>
        </View>}
        <View pointerEvents="box-none" style={styles.cardBody}>
          <View pointerEvents="none" style={styles.cardLines}>
            <Text style={[styles.cardName, narrow && styles.cardNameNarrow]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>
              {tableName(t)}
            </Text>
            {affordable && t.multiplier !== 0 ? (
              // Wraps between the two figures when the card is too narrow for both.
              <View style={styles.cardFigures}>
                <Text style={styles.cardInfo}>{T.baseScoreN(t.baseScore)}</Text>
                <Text style={styles.cardInfo}>{T.minCoinsN(t.minCoins)}</Text>
              </View>
            ) : (
              <Text style={[styles.cardInfo, !affordable && styles.short]} numberOfLines={2}>
                {cardInfo}
              </Text>
            )}
            {t.multiplier !== 0 && (
              <Text style={styles.cardAi} numberOfLines={2}>
                {T.aiMix[aiMixKind(t.aiSkill)]}
              </Text>
            )}
          </View>
          {t.multiplier === 0 && (
            <Pressable accessibilityRole="button" onPress={cycleAiLevel} hitSlop={6}>
              <Text style={styles.cardAiPick} numberOfLines={2}>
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
      {/* The decorative fan gives way on short screens when the reminder takes a row */}
      {(!compact || portrait) && !(remindBind && height < 480) && <TileFan width={portrait ? Math.round(width * 0.12) : fanTile} />}
      <Text style={styles.brand}>{T.brand}</Text>
      <Text style={[styles.brandSub, getLocale() === 'en' && { letterSpacing: 0.5 }]}>{T.brandSub}</Text>
      <Pressable
        accessibilityRole="button"
        disabled={!online || blocked}
        onPress={() => play(quick.id)}
        style={({ pressed }) => [styles.quick, (!online || blocked) && styles.disabled, pressed && styles.pressed]}
      >
        <View style={styles.inline}>
          <Play size={18} color="#412d15" fill="#412d15" />
          <Text style={styles.quickText}>{T.quickStart}</Text>
        </View>
        <Text style={styles.quickSub}>
          {tableName(quick)} · {quick.multiplier === 0 ? T.noCoins : T.baseScoreN(quick.baseScore)}
        </Text>
      </Pressable>
      <View style={styles.chips}>
        <Pressable onPress={onOpenTutorial} style={[styles.chip, tutorialDone === 0 && styles.chipHot]} accessibilityRole="button">
          <BookOpen size={16} color={tutorialDone === 0 ? '#52390d' : '#fff5d9'} />
          <Text style={[styles.chipText, tutorialDone === 0 && styles.chipHotText]}>{T.tutorialProgress(Math.max(0, tutorialDone), LESSON_COUNT)}</Text>
        </Pressable>
        <Pressable onPress={onOpenRules} style={styles.chip} accessibilityRole="button">
          <ScrollText size={16} color="#fff5d9" />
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
          <View key={table.id} style={styles.tableRow}>
            {renderTable(table)}
            {info.tables[i + 1] && renderTable(info.tables[i + 1])}
          </View>
        ))}
      </View>
      {/* Two ways to set up a table yourself: alone with AI, or with friends */}
      <View style={styles.roomRow}>
        <Pressable
          accessibilityRole="button"
          disabled={!online || blocked}
          onPress={() => setPrivateOpen(true)}
          style={({ pressed }) => [styles.private, blocked && styles.disabled, pressed && styles.pressed]}
        >
          <View style={styles.privateLines}>
            <View style={styles.inline}><House size={16} color="#ffe082" /><Text style={styles.privateName}>{T.privateRoom}</Text></View>
            <Text style={styles.privateInfo} numberOfLines={3}>
              {T.privateRoomHint}
            </Text>
          </View>
          {!narrow && <ChevronRight size={20} color="#ffe082" />}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!online || blocked}
          onPress={() => setFriendOpen(true)}
          style={({ pressed }) => [styles.private, blocked && styles.disabled, pressed && styles.pressed]}
        >
          <View style={styles.privateLines}>
            <View style={styles.inline}><Users size={16} color="#ffe082" /><Text style={styles.privateName}>{T.friend.entry}</Text></View>
            <Text style={styles.privateInfo} numberOfLines={3}>
              {T.friend.hint}
            </Text>
          </View>
          {!narrow && <ChevronRight size={20} color="#ffe082" />}
        </Pressable>
      </View>
    </View>
    </>
  );

  return (
    <Felt style={styles.root}>
      <View style={[styles.top, styles.capped]}>
        <Pressable style={[styles.profile, tiny && { flexGrow: 1 }]} onPress={() => onOpenAccount('profile')} accessibilityRole="button" accessibilityLabel={[T.account, account.nickname, account.balance, T.rank.label(T.rank.tiers[account.rank.tier], account.rank.points)].join(', ')}>
          {!tiny && <Text style={styles.avatar}>{account.avatar}</Text>}
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.nickname} numberOfLines={1}>{account.nickname}</Text>
            <View style={styles.inline}>
              <Coins size={13} color="#ffda75" />
              <Text style={styles.coins} numberOfLines={1}>{account.balance.toLocaleString()}</Text>
            </View>
            <Text style={styles.rank} numberOfLines={1}>{T.rank.label(T.rank.tiers[account.rank.tier], account.rank.points)}</Text>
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
          <Btn label={T.bindReminder.later} onPress={() => updateSettings({ bindReminderSnoozedUntil: Date.now() + 7 * 24 * 3600_000 })} />
        </View>
      )}

      {(limit || !online) && (
        <Text style={styles.limit}>
          {!online ? (status === 'connecting' ? T.connecting : T.offline) : limit!.kind === 'minor' ? T.minorLimit(limit!.until) : T.guestLimit(limit!.until)}
        </Text>
      )}

      {/* Portrait phones scroll: the quick start sits above the tables. Short landscape screens scroll when a notice takes up room. */}
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.capped, portrait ? styles.bodyPortrait : styles.body]}>
        {body}
      </ScrollView>

      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
      {friendRoom ? (
        <WaitingRoomSheet room={friendRoom} myId={account.playerId} actions={friend} />
      ) : (
        friendOpen && <FriendRoomEntrySheet maxHands={info.privateRoom.maxHands} actions={friend} onClose={() => setFriendOpen(false)} />
      )}
      {achievementsOpen && <AchievementsSheet token={token} account={account} onAccount={onAccount} onClose={() => setAchievementsOpen(false)} />}
      {privateOpen && (
        <PrivateRoomSheet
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

function PrivateRoomSheet({ info, balance, onClose, onCreate }: { info: ServerInfo; balance: number; onClose(): void; onCreate(o: GameOptions): void }) {
  const maxBase = Math.max(0, Math.min(Math.floor(balance * info.privateRoom.maxBaseRatio), info.privateRoom.maxBase));
  const [base, setBase] = useState(String(Math.min(10, maxBase)));
  const [hands, setHands] = useState(Math.min(4, info.privateRoom.maxHands));
  const [rules, setRules] = useState<PrivateRules>(DEFAULT_RULES);
  const [aiLevel, setAiLevel] = useState<AiLevel | null>(null);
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
    <Sheet title={T.privateRoom} onClose={onClose} footer={create}>
      <View style={styles.baseRow}>
        <Text style={styles.roomTitle}>{T.baseScore}</Text>
        <TextInput style={[formStyles.input, styles.base]} value={base} onChangeText={setBase} keyboardType="number-pad" accessibilityLabel={T.baseScore} />
      </View>
      <Text style={[formStyles.hint, baseNum === null && formStyles.error]}>
        {base.length ? T.maxBaseHint(maxBase) : T.baseRequired}
      </Text>
      {baseNum === 0 && <AiPicker value={aiLevel} onChange={setAiLevel} />}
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
        <ChevronRight color="#214738" size={18} style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }} />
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
      <Pressable accessible={false} onPress={onChange} style={styles.ruleLabel}>
        <Text style={formStyles.label}>{label}</Text>
      </Pressable>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: 12, paddingVertical: 12, gap: 8 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  topButtons: { flexDirection: 'row', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
    backgroundColor: '#123e32',
    borderRadius: 14,
    paddingVertical: 6,
    paddingHorizontal: 7,
    maxWidth: 220,
  },
  avatar: { fontSize: 23, width: 34, lineHeight: 34, textAlign: 'center', borderRadius: 17, overflow: 'hidden', backgroundColor: '#f8eed3' },
  nickname: { color: '#fff', fontWeight: '800', fontSize: 15 },
  coins: { flexShrink: 1, color: '#ffe082', fontWeight: '800', fontVariant: ['tabular-nums'] },
  rank: { color: '#c9e4d5', fontSize: 11, fontWeight: '800' },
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
  bindText: { flex: 1, minWidth: 180, color: '#e8f5e9', fontSize: 13 },
  capped: { width: '100%', maxWidth: 1180, alignSelf: 'center' },
  body: { flexGrow: 1, flexDirection: 'row', gap: 24 },
  hero: { width: '40%', alignItems: 'center', justifyContent: 'center', gap: 6 },
  heroCompact: { flex: 0.75 },
  // A short landscape screen scrolls when the table cards run tall: centring would push Quick start below the fold.
  heroShort: { justifyContent: 'flex-start' },
  scroll: { flex: 1 },
  bodyPortrait: { flexDirection: 'column', gap: 16, paddingBottom: 16 },
  heroPortrait: { width: '100%', paddingTop: 8 },
  tablesPortrait: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', justifyContent: 'flex-start' },
  brand: {
    color: '#fff8e1',
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: 2,
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 2 },
  },
  brandSub: { color: '#ffd54f', fontSize: 15, fontWeight: '800', letterSpacing: 6, marginTop: -4, textAlign: 'center' },
  quick: {
    marginTop: 6,
    backgroundColor: '#ffca28',
    borderRadius: 18,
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
  quickText: { color: '#3e2723', fontSize: 20, fontWeight: '900' },
  quickSub: { color: '#5d4037', fontSize: 12, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 4 },
  chip: { flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 38, backgroundColor: 'rgba(0,0,0,0.28)', borderRadius: 12, paddingVertical: 4, paddingHorizontal: 10 },
  chipHot: { backgroundColor: '#fff0c7' },
  chipText: { color: '#e8f5e9', fontSize: 12, fontWeight: '700' },
  chipHotText: { color: '#5d4100' },
  tablesArea: { flex: 1, gap: 8, minHeight: 0, justifyContent: 'center' },
  heading: { color: '#e8f5e9', fontSize: 14, fontWeight: '800' },
  grid: { gap: 10 },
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
  cardTap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 14 },
  stake: { borderWidth: 4, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  stakeLabel: { fontWeight: '900', fontVariant: ['tabular-nums'] },
  cardBody: { flex: 1, minWidth: 0, paddingVertical: 8, justifyContent: 'center', gap: 3 },
  cardLines: { gap: 3 },
  cardName: { fontSize: 17, fontWeight: '900', color: '#fff8e1' },
  cardNameNarrow: { fontSize: 14 },
  badgeWrap: { position: 'absolute', top: -8, right: 10 },
  badge: { fontSize: 10, fontWeight: '800', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8, overflow: 'hidden' },
  cardFigures: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  cardInfo: { fontSize: 12, color: '#e3f0e5', fontWeight: '700' },
  cardAi: { fontSize: 12, color: '#c8e6d6', marginTop: 2 },
  cardAiPick: { fontSize: 12, color: '#ffe082', fontWeight: '800', marginTop: 2 },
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
  privateName: { flexShrink: 1, fontSize: 15, fontWeight: '900', color: '#ffe082' },
  privateLines: { flex: 1, gap: 2 },
  privateInfo: { fontSize: 12, color: 'rgba(232,245,233,0.7)' },
  disabled: { opacity: 0.76 },
  pressed: { transform: [{ scale: 0.97 }] },
  short: { color: '#ffab91' },
  baseRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  base: { minWidth: 96, width: 132, textAlign: 'center', fontSize: 17, fontWeight: '800', color: '#214738' },
  roomTitle: { flexGrow: 1, color: '#214738', fontWeight: '800' },
  extraRules: { flexDirection: 'row', minHeight: 44, paddingHorizontal: 10, backgroundColor: '#e5ebe3', borderRadius: 10, alignItems: 'center' },
  ruleLabel: { flex: 1, justifyContent: 'center', minHeight: 38 },
});
