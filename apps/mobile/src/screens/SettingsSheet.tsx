import { colors, switchColors } from '../theme';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { updateSoundSettings, useSoundSettings } from '../audio/sound';
import { Choices } from '../components/Choices';
import { Tile } from '../components/Tile';
import { formStyles, Sheet } from '../components/Sheet';
import { TILE_SCALES, updateSettings, useSettings } from '../settings';
import { T } from '../strings';

export function SettingsSheet({ onClose }: { onClose(): void }) {
  const sections = { play: T.settings.play, sound: T.sound.title, display: T.settings.display };
  const [section, setSection] = useState<keyof typeof sections>('play');
  const settings = useSettings();
  const sound = useSoundSettings();
  const toggle = (label: string, value: boolean, onChange: (v: boolean) => void, hint?: string) => (
    <View style={styles.row}>
      <Pressable style={styles.copy} onPress={() => onChange(!value)} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" focusable={false}>
        <Text style={formStyles.label}>{label}</Text>
        {hint && <Text style={styles.hint}>{hint}</Text>}
      </Pressable>
      <Switch {...switchColors} accessibilityLabel={hint ? [label, hint].join(', ') : label} value={value} onValueChange={onChange} />
    </View>
  );
  return (
    <Sheet title={T.settings.title} onClose={onClose} width={440} contentKey={section}
      toolbar={<Choices<keyof typeof sections> options={['play', 'sound', 'display'] as const} value={section} label={key => sections[key]} onChange={setSection} />}>
      {section === 'play' && <View>
        {toggle(T.settings.fastPace, settings.fastPace, (v) => updateSettings({ fastPace: v }), T.settings.fastPaceHint)}
        {toggle(T.settings.markReady, settings.markReady, (v) => updateSettings({ markReady: v }))}
      </View>}
      {section === 'sound' && <View>
        {toggle(T.sound.muted, sound.muted, (v) => updateSoundSettings({ muted: v }), T.sound.muteHint)}
        {toggle(T.sound.effects, sound.effects, (v) => updateSoundSettings({ effects: v }))}
        {toggle(T.sound.music, sound.music, (v) => updateSoundSettings({ music: v }))}
        {toggle(T.sound.haptics, sound.haptics, (v) => updateSoundSettings({ haptics: v }), T.sound.hapticHint)}
        {toggle(T.settings.voice, settings.voice, (v) => updateSettings({ voice: v }))}
        {toggle(T.settings.announceTiles, settings.announceTiles, (v) => updateSettings({ announceTiles: v }), T.settings.announceTilesHint)}
        {toggle(T.settings.aiVoice, settings.aiVoice, (v) => updateSettings({ aiVoice: v }), T.settings.aiVoiceHint)}
      </View>}
      {section === 'display' && <View>
        {toggle(T.settings.animations, settings.animations, (v) => updateSettings({ animations: v }))}
        <Text style={styles.sizeLabel}>{T.settings.tileSize}</Text>
        <Choices options={TILE_SCALES} value={settings.tileScale} label={v => T.settings.tileSizes[TILE_SCALES.findIndex(scale => scale === v)]}
          onChange={tileScale => updateSettings({ tileScale })} />
        <View style={styles.preview} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {[0, 1, 2, 9, 22].map(tile => <Tile key={tile} tile={tile} width={Math.round(32 * settings.tileScale)} />)}
        </View>
      </View>}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, borderBottomWidth: 1, borderColor: '#e2e6dc' },
  sizeLabel: { ...formStyles.label, marginTop: 12, marginBottom: 8 },
  preview: { marginTop: 12, flexDirection: 'row', gap: 3, height: 80, justifyContent: 'center', alignItems: 'center', backgroundColor: '#194d3b', borderRadius: 12 },
  copy: { flex: 1, minHeight: 40, justifyContent: 'center', gap: 3 },
  hint: { fontSize: 13, lineHeight: 19, color: colors.muted },
});
