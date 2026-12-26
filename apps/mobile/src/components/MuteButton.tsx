/** One-tap master mute for the lobby and the table: silences effects, music and speech. */
import { Volume2, VolumeX } from 'lucide-react-native';
import { updateSoundSettings, useSoundSettings } from '../audio/sound';
import { T } from '../strings';
import { Btn } from './ActionBar';

export function MuteButton({ then, compact }: { then?(): void; compact?: boolean }) {
  const { muted } = useSoundSettings();
  return (
    <Btn
      silent
      label={T.muteLabel(muted)}
      icon={muted ? VolumeX : Volume2}
      iconOnly={compact}
      primary={muted}
      onPress={() => {
        then?.();
        void updateSoundSettings({ muted: !muted });
      }}
    />
  );
}
