import { colors } from '../theme';
import { AI_LEVELS, type AiLevel } from '@mahjong/protocol';
import { Minus, Plus } from 'lucide-react-native';
import { Choices } from './Choices';
import { StyleSheet, Text, View } from 'react-native';
import { T } from '../strings';
import { Btn } from './ActionBar';
import { formStyles } from './Sheet';

export function RoomOptions({ hands, maxHands, setHands, xueliu, setXueliu }: {
  hands: number;
  maxHands: number;
  setHands(n: number): void;
  xueliu: boolean;
  setXueliu(v: boolean): void;
}) {
  return (
    <>
      <View style={styles.row}>
        <Text style={styles.title}>{T.hands}</Text>
        <Btn iconOnly icon={Minus} label={T.fewerHands} disabled={hands <= 1} onPress={() => setHands(hands - 1)} />
        <Text style={styles.count}>{hands}</Text>
        <Btn iconOnly icon={Plus} label={T.moreHands} disabled={hands >= maxHands} onPress={() => setHands(hands + 1)} />
      </View>
      <View style={styles.group}>
        <Text style={styles.title}>{T.roomMode}</Text>
        <Choices options={[false, true]} label={T.modeName} value={xueliu} onChange={setXueliu} />
        <Text style={formStyles.hint}>{xueliu ? T.riverHint : T.battleHint}</Text>
      </View>
    </>
  );
}

export function AiPicker({ value, onChange }: { value: AiLevel | null; onChange(v: AiLevel | null): void }) {
  return (
    <View style={styles.group}>
      <Text style={styles.title}>{T.aiDifficulty}</Text>
      <Choices options={[null, ...AI_LEVELS]} label={(level) => level ? T.aiLevels[level] : T.aiMixed} value={value} onChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { flexGrow: 1, color: colors.ink, fontWeight: '800' },
  count: { minWidth: 35, textAlign: 'center', fontVariant: ['tabular-nums'], fontSize: 19, fontWeight: '900', color: '#173e32' },
});
