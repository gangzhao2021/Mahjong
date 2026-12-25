/** Speech bubbles at the seats, the chat panel, and the banter setting (PRD §6, §7, §18). */
import type { Seat } from '@mahjong/engine';
import type { BanterLevel, ChatCatalog, ChatEntry, SeatInfo, StickerId } from '@mahjong/protocol';
import { useEffect, useRef, useState } from 'react';
import type { LocalChatEntry } from '../net/useGame';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { getLocale, T } from '../strings';
import { bubbleLayout } from './bubbleLayout';
import { Btn } from './ActionBar';
import { useOverlayEdges } from './Felt';
import { PopIn } from './PopIn';
import { useKeyboardHeight } from './useKeyboardHeight';

const PANEL_WIDTH = 340;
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
        <PopIn key={e.id} from={0.8} style={[styles.bubble, layout.compact && styles.compactBubble, layout.position(((e.seat - mySeat + 4) % 4) as Seat, index)]}>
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
  const [target, setTarget] = useState<Seat | 'table'>('table');
  const edges = useOverlayEdges(PANEL_PADDING);
  const keyboard = useKeyboardHeight();
  const window = useWindowDimensions();
  const cramped = keyboard > 0 && window.height - keyboard < CRAMPED_HEIGHT;
  const list = useRef<FlatList<ChatEntry>>(null);
  const nameOf = (seat: Seat) => seats[seat]?.name ?? '';

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed, target);
    setText('');
  };

  const targets: (Seat | 'table')[] = ['table', ...seats.filter((s) => !s.isHuman).map((s) => s.seat)];
  // Keep the selected recipient in view when the narrower header replaces the strip.
  const recipients = (
    <ScrollView
      key={cramped ? String(target) : 'recipients'}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.chips}
    >
      {(cramped ? [target, ...targets.filter((t) => t !== target)] : targets).map((t) => (
        <Pressable
          key={String(t)}
          accessibilityRole="button"
          accessibilityState={{ selected: target === t }}
          onPress={() => setTarget(t)}
          style={[styles.chip, target === t && styles.chipOn]}
        >
          <Text style={styles.chipText}>{t === 'table' ? T.toTable : `@${nameOf(t)}`}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );

  // The panel runs to the top, right and bottom of the screen; the left edge stays where it is.
  const panelEdges = { ...edges, left: undefined, paddingLeft: PANEL_PADDING, width: PANEL_WIDTH + Number(edges.paddingRight) - PANEL_PADDING };
  return (
    <View style={[styles.panel, panelEdges]}>
      <View style={styles.panelHeader}>
        {cramped ? recipients : <Text style={styles.panelTitle}>{T.chat}</Text>}
        <Btn label={T.close} onPress={onClose} />
      </View>
      {!cramped && (
        <View style={styles.banterInline}>
          <Text style={styles.banterInlineLabel}>{T.banter}</Text>
          {(['mild', 'spicy', 'quiet'] as BanterLevel[]).map((l) => (
            <Pressable key={l} onPress={() => onBanter(l)} style={[styles.chip, banter === l && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: banter === l }}>
              <Text style={styles.chipText}>{T.banterLevels[l]}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <FlatList
        ref={list}
        keyboardShouldPersistTaps="handled"
        onLayout={() => list.current?.scrollToEnd({ animated: false })}
        style={[styles.log, cramped && styles.logCramped]}
        data={chat}
        keyExtractor={(e) => String(e.id)}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        renderItem={({ item }) => (
          <View style={styles.logRow}>
            <Text style={[styles.logLine, item.seat === mySeat && styles.mine]}>
              <Text style={styles.logName}>{nameOf(item.seat)}</Text>
              {item.target !== 'table' ? ` → ${nameOf(item.target)}` : ''}{T.colon}{item.text ?? ''} {stickerEmoji(catalog, item.sticker)}
            </Text>
            {/* AI lines and other real players' lines can be reported; a real player can also be blocked */}
            {canReport(item, mySeat, seats) ? (
              <View style={styles.lineActions}>
                {reported.includes(item.id) ? (
                  <Text style={styles.reported}>{T.reported}</Text>
                ) : (
                  <Pressable onPress={() => onReport(item.id)} accessibilityRole="button" accessibilityLabel={`${T.report} ${item.text}`} hitSlop={8}>
                    <Text style={styles.report}>{T.report}</Text>
                  </Pressable>
                )}
                {item.kind !== 'ai' && (
                  <Pressable onPress={() => onBlock(item.seat)} accessibilityRole="button" accessibilityLabel={`${T.block} ${nameOf(item.seat)}`} hitSlop={8}>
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
          <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={styles.strip} contentContainerStyle={styles.chips}>
            {catalog?.stickers.map((s) => (
              <Pressable key={s.id} onPress={() => onSticker(s.id)} accessibilityLabel={s.label} style={styles.sticker}>
                <Text style={styles.stickerText}>{s.emoji}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={styles.strip} contentContainerStyle={styles.chips}>
            {catalog?.quickPhrases.map((q) => (
              <Pressable key={q.id} onPress={() => onQuickPhrase(q.id)} style={styles.chip}>
                <Text style={styles.chipText}>{q.text}</Text>
              </Pressable>
            ))}
          </ScrollView>
          {recipients}
        </>
      )}
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder={T.chatPlaceholder}
          maxLength={getLocale() === 'en' ? 150 : 60}
          onSubmitEditing={send}
          returnKeyType="send"
        />
        <Btn label={T.send} primary disabled={!text.trim()} onPress={send} />
      </View>
    </View>
  );
}

export function BanterPicker({ level, onChange }: { level: BanterLevel; onChange(level: BanterLevel): void }) {
  return (
    <View style={styles.banter}>
      <Text style={styles.banterLabel}>{T.banter}</Text>
      <View style={styles.banterRow}>
        {(['mild', 'spicy', 'quiet'] as BanterLevel[]).map((l) => (
          <Btn key={l} label={T.banterLevels[l]} primary={level === l} onPress={() => onChange(l)} />
        ))}
      </View>
      <Text style={styles.banterHint}>{T.banterHint[level]}</Text>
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
    borderColor: '#ffca28',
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
  bubbleText: { lineHeight: 18, color: '#3e2723', fontSize: 15, fontWeight: '700', flexShrink: 1 },
  bubbleSticker: { fontSize: 26 },
  panel: {
    position: 'absolute',
    maxWidth: '75%',
    backgroundColor: 'rgba(253,250,242,0.98)',
    gap: 6,
  },
  panelHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  panelTitle: { fontSize: 16, fontWeight: '800', color: '#3e2723' },
  log: { flex: 1, minHeight: 80 },
  logCramped: { minHeight: 0 },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  logLine: { color: '#37474f', fontSize: 13, paddingVertical: 2, flexShrink: 1 },
  report: { color: '#90a4ae', fontSize: 11, textDecorationLine: 'underline' },
  reported: { color: '#90a4ae', fontSize: 11 },
  lineActions: { flexDirection: 'row', gap: 10 },
  mine: { color: '#1b5e20' },
  logName: { fontWeight: '700' },
  // One horizontally scrolling row each, so the log keeps most of the height on phones.
  strip: { flexGrow: 0 },
  chips: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  chip: { backgroundColor: '#eceff1', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  chipOn: { backgroundColor: '#ffd54f' },
  chipText: { fontSize: 12, color: '#263238' },
  sticker: { padding: 2 },
  stickerText: { fontSize: 22 },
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
  banter: { alignItems: 'center', gap: 6 },
  banterInline: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  banterInlineLabel: { color: '#5d4037', fontSize: 12 },
  banterLabel: { color: '#e8f5e9', fontSize: 14 },
  banterRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  banterHint: { color: '#c8e6c9', fontSize: 12 },
});
