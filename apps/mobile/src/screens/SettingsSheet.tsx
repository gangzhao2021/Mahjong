/** 设置: pace, voice callouts, AI voice, sound, animations and tile size. */
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { updateSoundSettings, useSoundSettings } from '../audio/sound';
import { Btn } from '../components/ActionBar';
import { formStyles, Sheet } from '../components/Sheet';
import { TILE_SCALES, updateSettings, useSettings } from '../settings';
import { T } from '../strings';

export function SettingsSheet({ onClose }: { onClose(): void }) {
  const settings = useSettings();
  const sound = useSoundSettings();
  const toggle = (label: string, value: boolean, onChange: (v: boolean) => void, hint?: string) => (
    <View style={styles.row}>
      <Pressable style={styles.copy} onPress={() => onChange(!value)} accessible={false} focusable={false}>
        <Text style={formStyles.label}>{label}</Text>
        {hint && <Text style={styles.hint}>{hint}</Text>}
      </Pressable>
      <Switch accessibilityLabel={label} accessibilityHint={hint} value={value} onValueChange={onChange} />
    </View>
  );
  return (
    <Sheet title={T.settings.title} onClose={onClose} width={440}>
      <Text accessibilityRole="header" style={styles.group}>{T.settings.play}</Text>
      {toggle(T.settings.fastPace, settings.fastPace, (v) => updateSettings({ fastPace: v }), T.settings.fastPaceHint)}
      {toggle(T.settings.markReady, settings.markReady, (v) => updateSettings({ markReady: v }))}
      <Text accessibilityRole="header" style={styles.group}>{T.sound.title}</Text>
      {toggle(T.settings.voice, settings.voice, (v) => updateSettings({ voice: v }))}
      {toggle(T.settings.announceTiles, settings.announceTiles, (v) => updateSettings({ announceTiles: v }), T.settings.announceTilesHint)}
      {toggle(T.settings.aiVoice, settings.aiVoice, (v) => updateSettings({ aiVoice: v }), T.settings.aiVoiceHint)}
      {toggle(T.sound.effects, sound.effects, (v) => updateSoundSettings({ effects: v }))}
      {toggle(T.sound.music, sound.music, (v) => updateSoundSettings({ music: v }))}
      <Text accessibilityRole="header" style={styles.group}>{T.settings.display}</Text>
      {toggle(T.settings.animations, settings.animations, (v) => updateSettings({ animations: v }))}
      <View style={formStyles.row}>
        <Text style={formStyles.label}>{T.settings.tileSize}</Text>
        {TILE_SCALES.map((scale, i) => (
          <Btn key={scale} label={T.settings.tileSizes[i]} primary={settings.tileScale === scale} onPress={() => updateSettings({ tileScale: scale })} />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { fontSize: 14, fontWeight: '800', color: '#14684d', borderBottomWidth: 1, borderColor: '#d7dfd6', paddingBottom: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1, minHeight: 40, justifyContent: 'center', gap: 3 },
  hint: { fontSize: 12, lineHeight: 17, color: '#53625e' },
});
