/** 好友房: open a room or join one by its 6-digit number, then wait for friends until the host starts. */
import { colors } from '../theme';
import type { AiLevel, FriendRoomInfo } from '@mahjong/protocol';
import { Share2, UserRoundPlus } from 'lucide-react-native';
import { Choices } from '../components/Choices';
import { AiPicker, RoomOptions } from '../components/RoomOptions';
import { roomCode } from '../game/roomInput';
import { useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { FormInput } from '../components/FormScroll';
import { Btn } from '../components/ActionBar';
import { formStyles, Sheet } from '../components/Sheet';
import { shareInvite } from '../net/invite';
import { T } from '../strings';

export interface FriendActions {
  create(handsPerGame: number, xueliu: boolean, aiLevel: AiLevel | null): void;
  join(code: string): void;
  leave(): void;
  /** `fillWithAi: false` plays with just the friends present (两房). */
  start(fillWithAi: boolean, memberIds: string[]): void;
}

/** Before joining: create a room, or type a friend's room number. */
export function FriendRoomEntrySheet({ interrupted, maxHands, actions, onClose }: { interrupted: React.ReactNode; maxHands: number; actions: FriendActions; onClose(): void }) {
  const [hands, setHands] = useState(Math.min(4, maxHands));
  const [xueliu, setXueliu] = useState(false);
  const [aiLevel, setAiLevel] = useState<AiLevel | null>(null);
  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);
  const number = roomCode(code);
  const submit = joining ? (
    <Btn label={T.friend.join} primary disabled={!number} onPress={() => number && actions.join(number)} />
  ) : (
    <Btn label={T.friend.create} primary onPress={() => actions.create(hands, xueliu, aiLevel)} />
  );
  return (
    <Sheet title={T.friend.title} onClose={onClose} width={460} footer={interrupted ?? submit}>
      <Choices<boolean> options={[false, true]} value={joining} label={(join) => join ? T.joinRoom : T.friend.createTitle} onChange={setJoining} />
      <Text style={formStyles.hint}>{T.friend.intro}</Text>
      {joining ? (
        <>
          <Text style={formStyles.label}>{T.friend.joinTitle}</Text>
          <FormInput
            style={[formStyles.input, styles.code]} maxFontSizeMultiplier={1.5}
            value={code}
            onChangeText={setCode}
            autoFocus keyboardType="number-pad" returnKeyType="go"
            placeholder="123456"
            accessibilityLabel={T.friend.roomNumber}
            onSubmitEditing={() => !interrupted && number && actions.join(number)}
          />
          {!!code && !number && <Text style={formStyles.error}>{T.wrongCode}</Text>}
        </>
      ) : (
        <>
          <RoomOptions hands={hands} maxHands={maxHands} setHands={setHands} xueliu={xueliu} setXueliu={setXueliu} />
          <AiPicker value={aiLevel} onChange={setAiLevel} />
        </>
      )}
    </Sheet>
  );
}

/** The waiting room: the number to share, who is in, and (for the host) the start button. */
export function WaitingRoomSheet({ busy, room, myId, actions }: { busy: boolean; room: FriendRoomInfo; myId: string; actions: FriendActions }) {
  const isHost = room.members.find((m) => m.playerId === myId)?.isHost ?? false;
  const [shareNote, setShareNote] = useState<string | null>(null);
  const share = async () => {
    const outcome = await shareInvite(room.code);
    setShareNote(outcome === 'copied' ? T.friend.copied : outcome === 'failed' ? T.friend.shareFailed : null);
  };
  const seats = Array.from({ length: room.maxPlayers }, (_, i) => room.members[i] ?? null);
  const { height, width, fontScale } = useWindowDimensions();
  const compact = height < 430 && width >= 480 && fontScale < 1.35;
  const memberIds = room.members.map((m) => m.playerId);
  const hostAway = room.members.some((m) => m.isHost && !m.online);
  const start = (
    <View style={[styles.buttons, compact && styles.inline]}>
      {isHost && room.members.length < 2 ? (
        <Text style={styles.waiting}>{T.friend.needFriend}</Text>
      ) : isHost && room.members.length < room.maxPlayers ? (
        <>
          {/* Not a full table: fill with AI, or play just the friends present (两房) */}
          <Btn label={T.friend.startWithAi} disabled={busy} onPress={() => actions.start(true, memberIds)} />
          <Btn label={T.friend.startJustUs(room.members.length)} primary disabled={busy} onPress={() => actions.start(false, memberIds)} />
        </>
      ) : isHost ? (
        <Btn label={T.friend.start} primary disabled={busy} onPress={() => actions.start(true, memberIds)} />
      ) : (
        <Text style={styles.waiting}>{hostAway ? T.friend.hostAway : T.friend.waitingHost}</Text>
      )}
    </View>
  );
  return (
    <Sheet title={T.friend.waitingTitle} width={480} footer={start}
      headerAction={<Btn label={T.friend.leave} disabled={busy} onPress={actions.leave} />}>
      <View style={[styles.codeBox, compact && styles.inline]}>
        <Text style={styles.codeLabel}>{T.friend.roomNumber}</Text>
        <Text style={styles.codeBig} selectable accessibilityLabel={room.code.split('').join(' ')} adjustsFontSizeToFit numberOfLines={1}>
          {room.code}
        </Text>
        {!compact && <Text style={styles.shareHint}>{T.friend.shareHint}</Text>}
        <Btn icon={Share2} label={T.friend.share} primary onPress={share} />
        {shareNote && <Text style={styles.note}>{shareNote}</Text>}
      </View>
      <Text style={styles.summary}>
        {room.members.length} / {room.maxPlayers} · {T.friend.rules(room.handsPerGame, T.modeName(room.xueliu))}
        {room.members.length < room.maxPlayers && room.aiLevel ? ` · ${T.aiDifficulty} ${T.aiLevels[room.aiLevel]}` : ''}
      </Text>
      {isHost && room.members.some((m) => !m.online) && (
        <Text accessibilityLiveRegion="polite" style={formStyles.hint}>{T.friend.offlineStart}</Text>
      )}
      <View style={styles.members}>
        {seats.map((m, i) => (
          <View key={i} style={[styles.member, compact && styles.smallMember, !m && styles.empty]}>
            {m ? <Text allowFontScaling={false} style={styles.avatar}>{m.avatar}</Text> : <UserRoundPlus size={24} color="#648075" />}
            <Text style={styles.name}>
              {m ? m.name : T.friend.openSeat}
            </Text>
            {m && (m.isHost || m.playerId === myId || !m.online) && (
              <Text style={styles.tag}>
                {[m.isHost && T.friend.host, m.playerId === myId && T.me, !m.online && T.friend.offline].filter(Boolean).join(' ')}
              </Text>
            )}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: 24, fontWeight: '800', letterSpacing: 5, textAlign: 'center', color: '#164235' },
  codeBox: { alignItems: 'center', gap: 5, backgroundColor: colors.pine, borderRadius: 14, padding: 12 },
  codeLabel: { color: '#e7f4eb', fontSize: 13, fontWeight: '700' },
  codeBig: { fontSize: 32, fontWeight: '900', letterSpacing: 6, color: colors.highlight, fontVariant: ['tabular-nums'] },
  shareHint: { color: '#d0ead9', fontSize: 12, textAlign: 'center', marginBottom: 4 },
  summary: { color: colors.ink, fontWeight: '800', textAlign: 'center' },
  members: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { color: colors.highlight, fontSize: 12, fontWeight: '700' },
  member: { flexGrow: 1, flexBasis: '45%', justifyContent: 'center', alignItems: 'center', gap: 2, backgroundColor: '#deeee4', borderRadius: 12, padding: 8 },
  smallMember: { flexBasis: '21%', padding: 4 },
  empty: { backgroundColor: colors.soft, borderWidth: 1, borderStyle: 'dashed', borderColor: '#abbdb2' },
  avatar: { fontSize: 24 },
  name: { textAlign: 'center', fontWeight: '800', color: '#244537', fontSize: 14, maxWidth: '100%' },
  tag: { fontSize: 12, color: '#39604d', textAlign: 'center' },
  buttons: { gap: 8 },
  inline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 },
  waiting: { color: colors.muted, textAlign: 'center', fontWeight: '700' },
});
