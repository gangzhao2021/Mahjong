/** Real-name verification and, under 14, a guardian's consent (China build, Appendix D.2). */
import { colors } from '../theme';
import type { AccountSummary } from '@mahjong/protocol';
import { useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { FormInput } from '../components/FormScroll';
import { Btn } from '../components/ActionBar';
import { formStyles } from '../components/Sheet';
import { idFormat } from '../auth/fields';
import { EntryPage, EntryTitle } from '../components/EntryPage';
import { LegalLinks } from './ConsentScreen';
import { api, ApiError } from '../net/api';
import { T } from '../strings';

export function RealNameScreen({ token, guardian = false, onVerified, onLogout }: { token: string; guardian?: boolean; onVerified(account: AccountSummary): void; onLogout(): void }) {
  const L = guardian ? T.guardian : T.realName;
  const nextField = useRef<TextInput>(null);
  const [name, setName] = useState('');
  const [idNumber, setIdNumber] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [visible, setVisible] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [idTouched, setIdTouched] = useState(false);
  const validName = name.trim().length >= 2;
  const validId = idFormat(idNumber);
  const EyeIcon = visible ? EyeOff : Eye;

  const submit = async () => {
    if (!validName || !validId || busy) return;
    setVisible(false);
    setBusy(true);
    setError(null);
    try {
      onVerified((await (guardian ? api.guardianConsent : api.realName)(token, name.trim(), idNumber.toUpperCase())).account);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'network') setError(T.loginErrors.network);
      else if (e instanceof ApiError && e.code === 'guardianNotAdult') setError(T.guardian.notAdult);
      else setError(e instanceof ApiError && e.code === 'invalidIdNumber' ? L.invalid : L.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <EntryPage>
      <EntryTitle title={L.title} />
      <Text style={styles.hint}>{L.hint}</Text>
      <LegalLinks privacyOnly />
      <View style={styles.field}>
        <Text style={formStyles.label}>{L.name}</Text>
        <FormInput returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => nextField.current?.focus()} style={styles.input} value={name} accessibilityLabel={L.name} editable={!busy}
          onChangeText={(v) => { setName(v); setError(null); }} onBlur={() => setNameTouched(true)}
          autoComplete="off" autoCorrect={false} maxLength={20} />
        {nameTouched && !validName && <Text accessibilityRole="alert" style={formStyles.error}>{T.nameHint}</Text>}
      </View>
      <View style={styles.field}>
        <Text style={formStyles.label}>{L.idNumber}</Text>
        <View style={styles.numberRow}>
          <FormInput inputRef={nextField} returnKeyType="done"
            style={[styles.input, styles.number]} value={idNumber} accessibilityLabel={L.idNumber}
            onChangeText={(v) => { setIdNumber(v); setError(null); }}
            onBlur={() => { setIdTouched(true); setVisible(false); }}
            editable={!busy} secureTextEntry={!visible} autoComplete="off" autoCorrect={false} autoCapitalize="characters" maxLength={18}
          />
          <Pressable style={styles.eye} onPress={() => setVisible(!visible)} disabled={busy}
            accessibilityRole="button" accessibilityLabel={visible ? T.hideId : T.showId}>
            <EyeIcon size={20} color="#285945" />
          </Pressable>
        </View>
        <Text style={idTouched && !validId ? formStyles.error : formStyles.hint}>{T.idHint}</Text>
      </View>
      {error && <Text accessibilityRole="alert" style={formStyles.error}>{error}</Text>}
      <Btn label={busy ? T.verifying : L.submit} primary disabled={busy || !validName || !validId} onPress={submit} />
      <Btn label={T.logout} disabled={busy} onPress={onLogout} />
    </EntryPage>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  hint: { color: colors.body, lineHeight: 22 },
  input: { ...formStyles.input, minWidth: 0 },
  numberRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  number: { flex: 1, paddingHorizontal: 8, fontVariant: ['tabular-nums'] },
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.soft, borderRadius: 12 },
});
