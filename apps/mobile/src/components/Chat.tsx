/** Speech bubbles at the seats, the chat panel, and the banter setting (PRD §6, §7, §18). */
import { colors, typography } from '../theme';
import type { Seat } from '@mahjong/engine';
import type { BanterLevel, ChatCatalog, ChatEntry, SeatInfo, StickerId } from '@mahjong/protocol';
import { Ellipsis, MessageCircle, Send, Smile, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import type { LocalChatEntry } from '../net/useGame';
import { useViewport } from './useViewport';
import { FlatList, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { getLocale, T } from '../strings';
import { bubbleLayout } from './bubbleLayout';
import { Choices } from './Choices';
import { formStyles } from './Sheet';
import { Btn } from './ActionBar';
import { useOverlayEdges } from './Felt';
import { PopIn } from './PopIn';
import { nearBottom } from './inputLayout';
import { keyboardDismissMode, useKeyboardHeight } from './useKeyboardHeight';

const PANEL_WIDTH = 380;
const PANEL_PADDING = 10;
/** Below this height, move recipients into the header and hide optional controls. */
const CRAMPED_HEIGHT = 320;

/** How long a speech bubble stays up: long enough to read the whole line. */
function bubbleMs(e: ChatEntry): number {
  return Math.min(10_000, 5_000 + (e.text?.length ?? 0) * 120);
}

export function stickerEmoji(catalog: ChatCatalog | null, id: StickerId | null): string {
  if (!id) return '';
  return catalog?.stickers.find((s) => s.id === id)?.emoji ?? '';
}

/** AI lines and other real players' lines can be reported. */
function canReport(e: ChatEntry, mySeat: Seat, seats: SeatInfo[]): boolean {
  return !!e.text && (e.kind === 'ai' || (e.seat !== mySeat && !!seats[e.seat]?.isHuman));
}

/** Latest line per seat, shown for a few seconds next to that seat. */
export function SpeechBubbles({
  chat,
  catalog,
  area,
  onOpen,
  seats,
  mySeat,
  reported,
  onReport,
}: {
  chat: LocalChatEntry[];
  catalog: ChatCatalog | null;
  area: { width: number; height: number };
  onOpen(): void;
  seats: SeatInfo[];
  mySeat: Seat;
  reported: number[];
  onReport(entryId: number): void;
}) {
  const [now, setNow] = useState(() => Date.now());
  /** The line a long press opened the Report action on (PRD §7.1, Appendix C). */
  const [reporting, setReporting] = useState<number | null>(null);
  const { fontScale } = useWindowDimensions();
  const layout = bubbleLayout(area.width, area.height, fontScale);
  const latest = new Map<Seat, LocalChatEntry>();
  for (const e of chat) latest.set(e.seat, e);
  const visible = layout ? [...latest.values()]
    .sort((a, b) => b.id - a.id)
    .slice(0, layout.slots)
    .filter((e) => e.localAt + bubbleMs(e) > now) : [];
  const nextExpiry = visible.length ? Math.min(...visible.map((e) => e.localAt + bubbleMs(e))) : null;

  useEffect(() => {
    if (nextExpiry === null) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry - Date.now()) + 30);
    return () => clearTimeout(t);
  }, [nextExpiry]);

  if (!layout) return null;
  return (
    <>
      {visible.map((e, index) => (
        <PopIn key={e.id} style={[styles.bubble, layout.compact && styles.compactBubble, layout.position(((e.seat - mySeat + 4) % 4) as Seat, index)]}>
          <Pressable
            style={styles.bubbleBody}
            accessibilityRole="button"
            onPress={onOpen}
            onLongPress={canReport(e, mySeat, seats) ? () => setReporting(e.id) : undefined}
            accessibilityHint={canReport(e, mySeat, seats) ? T.bubbleReportHint : undefined}
          >
            <Text style={[styles.bubbleText, layout.compact && styles.compactText]} numberOfLines={layout.lines}>
              <Text style={styles.bubbleName}>{seats[e.seat]?.name} </Text>{e.text}
            </Text>
            {e.sticker ? <Text style={styles.bubbleSticker}>{stickerEmoji(catalog, e.sticker)}</Text> : null}
          </Pressable>
          {reported.includes(e.id) ? (
            <Text style={styles.bubbleReported}>{T.reported}</Text>
          ) : reporting === e.id ? (
            <Pressable onPress={() => onReport(e.id)} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.bubbleReport}>{T.report}</Text>
            </Pressable>
          ) : null}
        </PopIn>
      ))}
    </>
  );
}

interface PanelProps {
  chat: ChatEntry[];
  catalog: ChatCatalog | null;
  seats: SeatInfo[];
  mySeat: Seat;
  onSend(text: string, target: Seat | 'table'): void;
  onQuickPhrase(id: string): void;
  onSticker(id: StickerId): void;
  onReport(entryId: number): void;
  reported: number[];
  /** Hide another real player's chat (friend rooms). */
  onBlock(seat: Seat): void;
  onClose(): void;
  /** The AI banter setting, kept inside the panel so it never covers the hand. */
  banter: BanterLevel;
  onBanter(level: BanterLevel): void;
}

export function ChatPanel({ chat, catalog, seats, mySeat, onSend, onQuickPhrase, onSticker, onReport, reported, onBlock, onClose, banter, onBanter }: PanelProps) {
  const [text, setText] = useState('');
  const [recipient, setRecipient] = useState<Seat | 'table'>('table');
  const [tools, setTools] = useState<'stickers' | 'phrases' | null>(null);
  const [actionsFor, setActionsFor] = useState<number | null>(null);
  const targets: (Seat | 'table')[] = ['table', ...seats.filter((s) => !s.empty && !s.isHuman).map((s) => s.seat)];
  const target = targets.includes(recipient) ? recipient : 'table';
  const edges = useOverlayEdges(PANEL_PADDING);
  const keyboard = useKeyboardHeight();
  const window = useWindowDimensions();
  const { height: available, large, short } = useViewport(keyboard);
  const cramped = available < CRAMPED_HEIGHT || (short && keyboard > 0);
  const compact = available < 430 || large;
  const inline = available < (large ? 166 : 132);
  const follow = useRef(true);
  const lastOffset = useRef(0);
  const list = useRef<FlatList<ChatEntry>>(null);
  const nameOf = (seat: Seat) => seats[seat]?.name ?? '';

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    follow.current = true;
    onSend(trimmed, target);
    setText('');
  };

  // Keep the selected recipient in view when the narrower header replaces the strip.
  const recipients = (
    <ScrollView
      key={compact ? String(target) : 'recipients'}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.chips}
    >
      {(compact ? [target, ...targets.filter((t) => t !== target)] : targets).map((t) => (
        <Pressable
          key={String(t)}
          accessibilityRole="button"
          accessibilityState={{ selected: target === t }}
          onPress={() => setRecipient(t)}
          style={[styles.chip, target === t && styles.chipOn]}
        >
          <Text style={[styles.chipText, target === t && styles.activeText]}>{t === 'table' ? T.toTable : `@${nameOf(t)}`}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );

  const close = <Btn icon={X} iconOnly label={T.close} onPress={onClose} />;
  const followLatest = () => {
    if (actionsFor !== null && actionsFor !== chat.at(-1)?.id) return;
    requestAnimationFrame(() => {
      if (follow.current) list.current?.scrollToEnd({ animated: false });
    });
  };

  // Give small phones the full safe width and keep a side panel on larger screens.
  const panelEdges = window.width <= 430 || inline ? edges : {
    ...edges, left: undefined, paddingLeft: PANEL_PADDING, width: Math.min(window.width * 0.78, PANEL_WIDTH + Number(edges.paddingRight) - PANEL_PADDING),
  };
  return (
    <View style={[styles.panel, panelEdges, compact && styles.compactPanel]}>
      {!inline && <View style={styles.panelHeader}>
        {compact ? recipients : <Text accessibilityRole="header" style={styles.panelTitle}>{T.chat}</Text>}
        {close}
      </View>}
      {!compact && (
        <View style={styles.banterInline}>
          <Text style={styles.banterInlineLabel}>{T.banter}</Text>
          {(['mild', 'spicy', 'quiet'] as BanterLevel[]).map((l) => (
            <Pressable key={l} onPress={() => onBanter(l)} style={[styles.chip, banter === l && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: banter === l }}>
              <Text style={[styles.chipText, banter === l && styles.activeText]}>{T.banterLevels[l]}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <FlatList
        ref={list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={keyboardDismissMode}
        onLayout={followLatest}
        scrollEventThrottle={16}
        onScroll={({ nativeEvent: e }) => {
          // A resize alone is not a request to stop following incoming messages.
          const y = Math.max(0, e.contentOffset.y);
          if (y !== lastOffset.current) follow.current = nearBottom(y, e.layoutMeasurement.height, e.contentSize.height);
          lastOffset.current = y;
        }}
        style={styles.log}
        contentContainerStyle={styles.messages}
        ListEmptyComponent={<Text style={styles.emptyLog}>{T.noChat}</Text>}
        data={chat}
        keyExtractor={(e) => String(e.id)}
        onContentSizeChange={followLatest}
        renderItem={({ item }) => (
          <View style={[styles.logRow, item.seat === mySeat && styles.mine]}>
            <View style={styles.messageHeader}>
              <Text style={styles.logName}>
                {seats[item.seat]?.avatar} {nameOf(item.seat)}
                {item.target !== 'table' ? ` → ${nameOf(item.target)}` : ''}
              </Text>
              {canReport(item, mySeat, seats) && (
                <Pressable accessibilityRole="button" accessibilityLabel={`${T.chatOptions} · ${nameOf(item.seat)}`}
                  accessibilityState={{ expanded: actionsFor === item.id }} hitSlop={5}
                  onPress={() => setActionsFor(actionsFor === item.id ? null : item.id)} style={styles.more}>
                  <Ellipsis size={20} color="#335d4c" />
                </Pressable>
              )}
            </View>
            {!!item.text && <Text style={styles.logLine}>{item.text}</Text>}
            {!!item.sticker && <Text style={styles.stickerText}>{stickerEmoji(catalog, item.sticker)}</Text>}
            {actionsFor === item.id && canReport(item, mySeat, seats) ? (
              <View style={styles.lineActions}>
                {reported.includes(item.id) ? (
                  <Text style={styles.reported}>{T.reported}</Text>
                ) : (
                  <Pressable onPress={() => onReport(item.id)} accessibilityRole="button" accessibilityLabel={`${T.report} ${item.text}`}>
                    <Text style={styles.report}>{T.report}</Text>
                  </Pressable>
                )}
                {item.kind !== 'ai' && (
                  <Pressable onPress={() => onBlock(item.seat)} accessibilityRole="button" accessibilityLabel={`${T.block} ${nameOf(item.seat)}`}>
                    <Text style={styles.report}>{T.block}</Text>
                  </Pressable>
                )}
              </View>
            ) : null}
          </View>
        )}
      />
      {!cramped && (
        <>
          {!compact && recipients}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={styles.toolbar}>
            {catalog && (['stickers', 'phrases'] as const).map((key) => {
              const Icon = key === 'stickers' ? Smile : MessageCircle;
              return (
                <Pressable key={key} onPress={() => { Keyboard.dismiss(); setTools(tools === key ? null : key); }}
                  accessibilityRole="button" accessibilityState={{ expanded: tools === key }}
                  style={[styles.tool, large && styles.wideTool, tools === key && styles.chipOn]}>
                  <Icon size={16} color={tools === key ? colors.light : colors.ink} />
                  <Text style={[styles.chipText, tools === key && styles.activeText]}>{key === 'stickers' ? T.stickers : T.quickPhrases}</Text>
                </Pressable>
              );
            })}
            {compact && (
              <Pressable accessibilityRole="button" accessibilityLabel={`${T.banter} · ${T.banterLevels[banter]}`}
                style={[styles.tool, large && styles.wideTool]} onPress={() => onBanter(banter === 'mild' ? 'spicy' : banter === 'spicy' ? 'quiet' : 'mild')}>
                <Text style={styles.chipText}>{T.banterLevels[banter]}</Text>
              </Pressable>
            )}
          </ScrollView>
          {tools && (
            <>
              {target !== 'table' && <Text style={styles.notice}>{T.tableOnly}</Text>}
              <ScrollView key={tools} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={styles.strip} contentContainerStyle={styles.chips}>
                {tools === 'stickers' ? catalog?.stickers.map((s) => (
                  <Pressable key={s.id} onPress={() => { follow.current = true; onSticker(s.id); }} accessibilityRole="button" accessibilityLabel={s.label} style={styles.sticker}>
                    <Text style={styles.stickerText}>{s.emoji}</Text>
                  </Pressable>
                )) : catalog?.quickPhrases.map((q) => (
                  <Pressable key={q.id} onPress={() => { follow.current = true; onQuickPhrase(q.id); }} accessibilityRole="button" style={styles.chip}>
                    <Text style={styles.chipText}>{q.text}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          )}
        </>
      )}
      <View style={styles.inputRow}>
        {inline && close}
        {inline && target !== 'table' && <Text numberOfLines={1} style={styles.address}>@{nameOf(target)}</Text>}
        <TextInput
          style={styles.input}
          disableFullscreenUI
          {...(Platform.OS === 'web' ? { blurOnSubmit: false } : { submitBehavior: 'submit' })}
          onFocus={() => setTools(null)}
          value={text}
          onChangeText={setText}
          accessibilityLabel={T.chatPlaceholder}
          placeholder={target === 'table' ? T.chatPlaceholder : `@${nameOf(target)}`}
          placeholderTextColor="#56675e"
          maxLength={getLocale() === 'en' ? 150 : 60}
          onSubmitEditing={send}
          returnKeyType="send"
        />
        <Btn icon={Send} iconOnly={inline} label={T.send} primary disabled={!text.trim()} onPress={send} />
      </View>
    </View>
  );
}

export function BanterPicker({ level, onChange }: { level: BanterLevel; onChange(level: BanterLevel): void }) {
  return (
    <View style={formStyles.field}>
      <Text style={formStyles.label}>{T.banter}</Text>
      <Choices<BanterLevel> options={['mild', 'spicy', 'quiet']} value={level} label={l => T.banterLevels[l]} onChange={onChange} />
      <Text style={formStyles.hint}>{T.banterHint[level]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bubbleBody: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  bubbleReport: { color: '#b71c1c', fontSize: 13, fontWeight: '700', marginLeft: 6, textDecorationLine: 'underline' },
  bubbleReported: { color: '#607d8b', fontSize: 12, marginLeft: 6 },
  bubble: {
    position: 'absolute',
    maxWidth: 260,
    backgroundColor: '#fffdf5',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 2,
    borderColor: colors.gold,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  compactBubble: { paddingHorizontal: 7, paddingVertical: 4 },
  compactText: { fontSize: 13, lineHeight: 16 },
  bubbleName: { color: '#86601a', fontSize: 13 },
  bubbleText: { lineHeight: 18, color: colors.ink, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  bubbleSticker: { fontSize: 26 },
  panel: {
    position: 'absolute',
    backgroundColor: colors.paper,
    gap: 7,
  },
  compactPanel: { gap: 4 },
  panelHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  panelTitle: { ...typography.title, color: colors.ink },
  log: { flex: 1, minHeight: 0, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
  messages: { paddingVertical: 8, gap: 8 },
  emptyLog: { textAlign: 'center', color: colors.muted, paddingVertical: 12 },
  logRow: { alignSelf: 'flex-start', maxWidth: '92%', paddingHorizontal: 12, paddingVertical: 7, gap: 2, backgroundColor: colors.soft, borderRadius: 14, borderTopLeftRadius: 3 },
  mine: { alignSelf: 'flex-end', backgroundColor: '#ffedbd', borderTopLeftRadius: 14, borderTopRightRadius: 3 },
  messageHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  logName: { flexShrink: 1, fontSize: 13, color: colors.body, fontWeight: '800' },
  more: { alignItems: 'center', justifyContent: 'center', width: 32, height: 28 },
  logLine: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  report: { color: '#942d20', fontSize: 13, padding: 9, fontWeight: '700' },
  reported: { color: '#41554d', fontSize: 13 },
  lineActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  strip: { flexGrow: 0, flexShrink: 1 },
  chips: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  chip: { backgroundColor: colors.soft, borderRadius: 12, paddingHorizontal: 11, minHeight: 36, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.selected },
  activeText: { color: colors.light },
  chipText: { fontSize: 13, color: colors.ink, fontWeight: '700' },
  toolbar: { flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  wideTool: { flex: 0, flexBasis: 'auto', paddingHorizontal: 10 },
  tool: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 36, borderRadius: 12, backgroundColor: '#f3efe3' },
  notice: { color: '#624d24', fontSize: 12 },
  sticker: { padding: 6 },
  stickerText: { fontSize: 23 },
  address: { maxWidth: '25%', color: colors.ink, fontWeight: '700' },
  inputRow: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  input: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#cfd8dc',
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
  },
  banterInline: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  banterInlineLabel: { color: colors.muted, fontSize: 12 },
});
