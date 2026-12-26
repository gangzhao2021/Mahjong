// Google Sign-In also ships an Expo iOS adapter. react-native.config.js only
// excludes its React Native module, so both autolinkers need the same policy.
const { withPodfile, withSettingsGradle } = require('expo/config-plugins');

module.exports = (config, { china, wechat }) => {
  const exclude = [];
  if (china) exclude.push('@react-native-google-signin/google-signin');
  if (!wechat) exclude.push('expo-wechat');
  const list = JSON.stringify(exclude);

  withPodfile(config, (mod) => {
    const file = mod.modResults;
    const call = `use_expo_modules!(exclude: ${list})`;
    file.contents = file.contents.replace(/use_expo_modules!(?:\(exclude: \[.*\]\))?$/m, call);
    if (!file.contents.includes(call)) throw new Error('Could not configure auth modules in CocoaPods');
    return mod;
  });
  return withSettingsGradle(config, (mod) => {
    const file = mod.modResults;
    const call = `expoAutolinking.exclude = ${list}\nexpoAutolinking.useExpoModules()`;
    file.contents = file.contents.replace(/(?:expoAutolinking\.exclude = \[.*\]\n)?expoAutolinking\.useExpoModules\(\)/, call);
    if (!file.contents.includes(call)) throw new Error('Could not configure auth modules in Gradle');
    return mod;
  });
};
