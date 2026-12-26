/** 中文 / English switch (global build only; the China build is always Chinese). */
import { Text, View } from 'react-native';
import { Choices } from './Choices';
import { changeLocale, chinaBuild } from '../i18n';
import { getLocale, T, type Locale } from '../strings';
import { formStyles } from './Sheet';

export function LanguagePicker({ label = true }: { label?: boolean }) {
  if (chinaBuild) return null;
  const current = getLocale();
  const picker = <Choices<Locale> options={['zh', 'en']} value={current} label={lang => T.language[lang]} onChange={lang => changeLocale(lang)} />;
  if (!label) return picker;
  return (
    <View style={formStyles.field}>
      <Text style={formStyles.label}>{T.language.title}</Text>
      {picker}
    </View>
  );
}
